import { afterEach, describe, expect, it } from "vitest";
import { AGENT_DEFINITIONS } from "../../packages/services/src/agent-registry";
import { toolsFor } from "../../packages/services/src/agent-runner";
import { AGENT_TOOLS, findTool, toolJsonSchema } from "../../packages/services/src/agent-tools";
import { AppError } from "../../packages/services/src/errors";
import { audioExtension, costOf, functionCalls, MODEL_PRICES, openAiResponses, outputText, speakText, transcribeAudio } from "../../packages/services/src/openai";
import { PERMISSIONS, ROLE_PERMISSIONS } from "../../packages/services/src/permissions";
import { redisConnection } from "../../packages/services/src/workflow-worker";

const userWith = (role: keyof typeof ROLE_PERMISSIONS) => ({ id: "1", roles: [{ name: role, permissions: [...ROLE_PERMISSIONS[role]] }] });

describe("agent registry", () => {
  it("has the nine agents the brief lists", () => {
    expect(AGENT_DEFINITIONS.map((agent) => agent.key).sort()).toEqual(["crm", "executive", "finance", "hr", "marketing", "operations", "partnerships", "project", "sales"]);
  });

  it("names only tools that exist, and no agent holds a tool above its own level", () => {
    for (const agent of AGENT_DEFINITIONS) {
      for (const name of agent.tools) {
        const tool = findTool(name);
        expect(tool, `${agent.key}: ${name}`).toBeDefined();
        expect(tool!.level, `${agent.key}: ${name}`).toBeLessThanOrEqual(agent.maxLevel);
      }
    }
  });

  it("gives no agent any HR permission, whoever is asking", () => {
    for (const tool of AGENT_TOOLS) {
      expect(tool.permission.startsWith("hr."), tool.name).toBe(false);
      expect(PERMISSIONS as readonly string[]).toContain(tool.permission);
    }
    expect(ROLE_PERMISSIONS.AI_SERVICE).toEqual([]);
  });

  it("gives the HR agent reads only, even for a Super Admin", () => {
    const tools = toolsFor("hr", 3, userWith("SUPER_ADMIN"));
    expect(tools.map((tool) => tool.name).sort()).toEqual(["list_my_tasks", "search_documents"]);
    expect(tools.every((tool) => tool.level === 1)).toBe(true);
  });

  it("marks every financial tool level 3, and explains every change to the person approving it", () => {
    for (const name of ["create_draft_invoice", "record_payment", "mark_opportunity_won"]) expect(findTool(name)!.level, name).toBe(3);
    for (const tool of AGENT_TOOLS.filter((item) => item.level >= 2)) expect(tool.summarise, tool.name).toBeDefined();
    for (const tool of AGENT_TOOLS.filter((item) => item.permission.startsWith("finance.") && item.permission !== "finance.read")) expect(tool.level, tool.name).toBe(3);
  });

  it("offers only what the person's role allows, and only up to the agent's level", () => {
    const names = (key: string, level: number, role: keyof typeof ROLE_PERMISSIONS) => toolsFor(key, level, userWith(role)).map((tool) => tool.name);
    expect(names("finance", 3, "BUSINESS_DEVELOPMENT")).not.toContain("record_payment");
    expect(names("finance", 3, "BUSINESS_DEVELOPMENT")).not.toContain("profit_and_loss");
    expect(names("finance", 3, "FINANCE")).toContain("record_payment");
    expect(names("finance", 1, "FINANCE")).not.toContain("record_payment");
    expect(names("finance", 2, "FINANCE")).toContain("profit_and_loss");
  });

  it("produces a JSON schema for every tool, with money as text", () => {
    for (const tool of AGENT_TOOLS) expect(toolJsonSchema(tool).type, tool.name).toBe("object");
    const payment = toolJsonSchema(findTool("record_payment")!) as { properties: { amount: { type: string } } };
    expect(payment.properties.amount.type).toBe("string");
  });

  it("refuses money sent as a number", () => {
    const parsed = findTool("record_payment")!.schema.safeParse({ invoiceId: "7f0c7a1e-1111-4111-8111-111111111111", amount: 1500.5, date: "2026-01-01", bankAccountId: "7f0c7a1e-1111-4111-8111-111111111111" });
    expect(parsed.success).toBe(false);
  });
});

describe("OpenAI client", () => {
  const original = { key: process.env.OPENAI_API_KEY, base: process.env.OPENAI_BASE_URL };
  afterEach(() => { process.env.OPENAI_API_KEY = original.key; process.env.OPENAI_BASE_URL = original.base; });
  const failing = (status: number) => (async () => new Response("SECRET ECHO of the request", { status })) as unknown as typeof fetch;

  it.each([
    ["responses", () => openAiResponses(failing(200))({ model: "m", instructions: "", input: [], tools: [] })],
    ["transcription", () => transcribeAudio(new Uint8Array(4), "audio/webm", failing(200))],
    ["speech", () => speakText("hi", failing(200))],
  ])("%s says the key is missing, and never calls out", async (_name, call) => {
    process.env.OPENAI_API_KEY = "";
    const error = await call().catch((err) => err) as AppError;
    expect(error).toBeInstanceOf(AppError);
    expect(error.status).toBe(503);
    expect(error.message).toContain("OPENAI_API_KEY");
  });

  it("names the likely variable on a rejected key, and never repeats the provider's words or the key", async () => {
    process.env.OPENAI_API_KEY = "secret-key-value";
    const error = await openAiResponses(failing(401))({ model: "m", instructions: "", input: [], tools: [] }).catch((err) => err) as AppError;
    expect(error.message).toContain("OPENAI_API_KEY");
    expect(error.message).not.toContain("secret-key-value");
    expect(error.message).not.toContain("SECRET ECHO");
  });

  it("sends store false, and uses the configured address", async () => {
    process.env.OPENAI_API_KEY = "k";
    process.env.OPENAI_BASE_URL = "http://gateway.example/v1/";
    let url = "";
    let sent: Record<string, unknown> = {};
    const fetcher = (async (target: string, init: RequestInit) => { url = target; sent = JSON.parse(String(init.body)); return Response.json({ output: [] }); }) as unknown as typeof fetch;
    await openAiResponses(fetcher)({ model: "m", instructions: "i", input: [], tools: [] });
    expect(url).toBe("http://gateway.example/v1/responses");
    expect(sent.store).toBe(false);
  });

  it("reads messages and function calls out of a response", () => {
    const response = { output: [
      { type: "reasoning" },
      { type: "message", content: [{ type: "output_text", text: "Hello " }, { type: "output_text", text: "there" }] },
      { type: "function_call", call_id: "c", name: "n", arguments: "{}" },
    ] };
    expect(outputText(response)).toBe("Hello there");
    expect(functionCalls(response).map((call) => call.name)).toEqual(["n"]);
  });

  it("calculates cost exactly, and records no cost for a model with no known price", () => {
    expect(MODEL_PRICES["gpt-5.4-mini"]).toBeDefined();
    expect(costOf("gpt-5.4-mini", 1000000, 1000000)).toBe("5.250000");
    expect(costOf("gpt-5.4-mini", 1, 0)).toBe("0.000001");
    expect(costOf("a-model-we-do-not-know", 1000, 1000)).toBeNull();
  });

  it("accepts browser audio types, and refuses anything else", async () => {
    expect(audioExtension("audio/webm;codecs=opus")).toBe("webm");
    expect(audioExtension("application/x-msdownload")).toBeNull();
    process.env.OPENAI_API_KEY = "k";
    const error = await transcribeAudio(new Uint8Array(4), "text/html", failing(200)).catch((err) => err) as AppError;
    expect(error.status).toBe(415);
    const empty = await transcribeAudio(new Uint8Array(0), "audio/webm", failing(200)).catch((err) => err) as AppError;
    expect(empty.status).toBe(400);
  });
});

describe("redis connection", () => {
  it("says REDIS_URL is missing", () => {
    expect(() => redisConnection("")).toThrow("REDIS_URL");
  });

  it("reads each part of the address", () => {
    expect(redisConnection("rediss://user:p%40ss@cache.example:6380/2")).toMatchObject({ host: "cache.example", port: 6380, username: "user", password: "p@ss", db: 2, tls: {}, maxRetriesPerRequest: null });
    expect(redisConnection("redis://localhost")).toMatchObject({ host: "localhost", port: 6379, tls: undefined });
  });
});
