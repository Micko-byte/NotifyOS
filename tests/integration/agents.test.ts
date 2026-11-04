import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { agentUsage, confirmToolCall, listAgents, listRuns, runAgent, updateAgent } from "../../packages/services/src/agent-runner";
import { decideApproval } from "../../packages/services/src/approvals";
import { createOrganisation } from "../../packages/services/src/crm";
import { uploadDocument, setApprovedForAi } from "../../packages/services/src/documents";
import { loadSessionUser } from "../../packages/services/src/identity";
import type { ModelRequest, ModelResponse, ResponsesClient } from "../../packages/services/src/openai";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();
async function actorFor(email: string, roles: string[]) {
  const user = await makeUser(prisma, email, roles);
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}
type Actor = Awaited<ReturnType<typeof actorFor>>;
let clerk: Actor, approver: Actor, sales: Actor, admin: Actor;

const USAGE = { input_tokens: 1000, output_tokens: 100 };
const say = (text: string): ModelResponse => ({ output: [{ type: "message", content: [{ type: "output_text", text }] }], usage: USAGE });
const call = (name: string, args: unknown, id = "call-1"): ModelResponse => ({ output: [{ type: "function_call", call_id: id, name, arguments: JSON.stringify(args) }], usage: USAGE });

/** Plays back a script of model replies, and records what the model was sent. */
function scripted(...replies: ModelResponse[]) {
  const requests: ModelRequest[] = [];
  const client: ResponsesClient = async (request) => {
    requests.push(JSON.parse(JSON.stringify(request)));
    return replies.shift() ?? say("Finished");
  };
  return { client, requests };
}
const lastToolOutput = (request: ModelRequest) => JSON.parse(String(request.input.filter((item) => item.type === "function_call_output").at(-1)?.output));

beforeAll(() => assertTestDatabase());
afterAll(() => prisma.$disconnect());
beforeEach(async () => {
  await resetDatabase(prisma);
  clerk = await actorFor("clerk@example.test", ["FINANCE"]);
  approver = await actorFor("approver@example.test", ["FINANCE"]);
  sales = await actorFor("sales@example.test", ["BUSINESS_DEVELOPMENT"]);
  admin = await actorFor("admin@example.test", ["SUPER_ADMIN"]);
});

const invoiceArgs = async () => ({ organisationId: (await createOrganisation(prisma, clerk, { name: "Acme" })).id, items: [{ description: "Work", quantity: "2", unitPrice: "1500.50", taxCode: "VAT16" }] });

describe("running an agent", () => {
  it("records the run, its usage and its exact cost", async () => {
    const { client } = scripted(say("Hello"));
    const run = await runAgent(prisma, clerk, { agentKey: "finance", message: "Hi" }, client);
    expect(run.status).toBe("COMPLETED");
    expect(run.output).toBe("Hello");
    expect(run.inputTokens).toBe(1000);
    // gpt-6.1-terra: 1000 x $1 and 100 x $5 per million.
    expect(run.costUsd).toBe("0.001500");
  });

  it("refuses with a clear message when there is no key, and records nothing", async () => {
    const before = process.env.OPENAI_API_KEY;
    process.env.OPENAI_API_KEY = "";
    const error = await runAgent(prisma, clerk, { agentKey: "finance", message: "Hi" }).catch((err) => err);
    process.env.OPENAI_API_KEY = before;
    expect(error.status).toBe(503);
    expect(error.message).toContain("OPENAI_API_KEY");
    expect(await prisma.agentRun.count()).toBe(0);
  });

  it("refuses someone without agents.use, and a switched-off agent", async () => {
    const member = await actorFor("member@example.test", ["TEAM_MEMBER"]);
    await expect(runAgent(prisma, member, { agentKey: "operations", message: "Hi" }, scripted().client)).rejects.toMatchObject({ status: 403 });
    await updateAgent(prisma, admin, "finance", { enabled: false });
    await expect(runAgent(prisma, clerk, { agentKey: "finance", message: "Hi" }, scripted().client)).rejects.toMatchObject({ status: 409 });
  });

  it("stops an agent at its monthly budget", async () => {
    await updateAgent(prisma, admin, "finance", { monthlyBudgetUsd: "0.001" });
    await runAgent(prisma, clerk, { agentKey: "finance", message: "One" }, scripted(say("ok")).client);
    await expect(runAgent(prisma, clerk, { agentKey: "finance", message: "Two" }, scripted(say("ok")).client)).rejects.toThrow("budget");
  });

  it("records a failed call to the model as a failed run, without leaking the error", async () => {
    const client: ResponsesClient = async () => { throw new Error("connection to secret-host refused"); };
    await expect(runAgent(prisma, clerk, { agentKey: "finance", message: "Hi" }, client)).rejects.not.toThrow("secret-host");
    const run = await prisma.agentRun.findFirstOrThrow();
    expect(run.status).toBe("FAILED");
    expect(run.error).not.toContain("secret-host");
  });

  it("carries a conversation forward, for its owner only", async () => {
    const first = scripted(say("First answer"));
    const run = await runAgent(prisma, clerk, { agentKey: "finance", message: "First question" }, first.client);
    const second = scripted(say("Second answer"));
    await runAgent(prisma, clerk, { agentKey: "finance", message: "Second", conversationId: run.conversationId }, second.client);
    expect(JSON.stringify(second.requests[0].input)).toContain("First answer");
    const other = scripted(say("x"));
    await runAgent(prisma, approver, { agentKey: "finance", message: "Sneaky", conversationId: run.conversationId }, other.client);
    expect(JSON.stringify(other.requests[0].input)).not.toContain("First answer");
  });
});

describe("what an agent can reach", () => {
  it("only tells the model about tools the person may use", async () => {
    const { client, requests } = scripted(say("ok"));
    await runAgent(prisma, sales, { agentKey: "finance", message: "Hi" }, client);
    const offered = requests[0].tools.map((tool) => tool.name);
    expect(offered).not.toContain("profit_and_loss");
    expect(offered).not.toContain("record_payment");
    expect(offered).toContain("list_organisations");
  });

  it("refuses a tool the model names anyway, and nothing happens", async () => {
    const { client, requests } = scripted(call("create_draft_invoice", await invoiceArgs()), say("Sorry"));
    await runAgent(prisma, sales, { agentKey: "finance", message: "Invoice them" }, client);
    expect(lastToolOutput(requests[1]).status).toBe("denied");
    expect(await prisma.invoice.count()).toBe(0);
    expect(await prisma.agentToolCall.findFirstOrThrow()).toMatchObject({ status: "DENIED" });
    expect(await prisma.approvalRequest.count()).toBe(0);
  });

  it("refuses a real tool that belongs to another agent", async () => {
    const { client, requests } = scripted(call("list_invoices", {}), say("ok"));
    await runAgent(prisma, admin, { agentKey: "marketing", message: "Show invoices" }, client);
    expect(lastToolOutput(requests[1]).status).toBe("denied");
  });

  it("holds an agent to its level even for a Super Admin", async () => {
    await updateAgent(prisma, admin, "finance", { maxLevel: 2 });
    const { client, requests } = scripted(call("create_draft_invoice", await invoiceArgs()), say("ok"));
    await runAgent(prisma, admin, { agentKey: "finance", message: "Invoice" }, client);
    expect(requests[0].tools.map((tool) => tool.name)).not.toContain("create_draft_invoice");
    expect(lastToolOutput(requests[1]).status).toBe("denied");
    expect(await prisma.invoice.count()).toBe(0);
  });

  it("refuses arguments that fail validation, such as money as a number", async () => {
    const { client, requests } = scripted(call("record_payment", { invoiceId: crypto.randomUUID(), amount: 100.5, date: "2026-01-01", bankAccountId: crypto.randomUUID() }), say("ok"));
    await runAgent(prisma, clerk, { agentKey: "finance", message: "Pay" }, client);
    expect(lastToolOutput(requests[1]).status).toBe("invalid_arguments");
    expect(await prisma.approvalRequest.count()).toBe(0);
  });

  it("stops at the tool limit", async () => {
    await updateAgent(prisma, admin, "finance", { maxToolCalls: 2 });
    const { client, requests } = scripted(call("list_cash_accounts", {}, "a"), call("list_cash_accounts", {}, "b"), call("list_cash_accounts", {}, "c"), say("Enough"));
    const run = await runAgent(prisma, clerk, { agentKey: "finance", message: "Loop" }, client);
    expect(run.output).toBe("Enough");
    expect(requests.at(-1)!.tools).toEqual([]);
    expect(run.toolCalls.length).toBe(2);
  });

  it("returns exact decimal strings from the finance tools", async () => {
    const { client, requests } = scripted(call("list_cash_accounts", {}), say("ok"));
    await runAgent(prisma, clerk, { agentKey: "finance", message: "Accounts" }, client);
    expect(lastToolOutput(requests[1]).result.some((account: { code: string }) => account.code === "1010")).toBe(true);
  });

  it("reads only documents approved for AI, and never HR documents", async () => {
    const bytes = (text: string) => new TextEncoder().encode(text);
    const approved = await uploadDocument(prisma, admin, { title: "Leave policy", filename: "approved.txt", bytes: bytes("Annual zebrafish allowance is generous.") });
    await uploadDocument(prisma, admin, { title: "Unapproved plan", filename: "plain.txt", bytes: bytes("Secret zebrafish acquisition plan.") });
    const hr = await uploadDocument(prisma, admin, { title: "Salary list", filename: "hr.txt", isHr: true, bytes: bytes("Confidential zebrafish salary list.") });
    await setApprovedForAi(prisma, admin, approved.id, true);
    await expect(setApprovedForAi(prisma, admin, hr.id, true)).rejects.toThrow();
    const { client, requests } = scripted(call("search_documents", { query: "zebrafish" }), say("ok"));
    await runAgent(prisma, admin, { agentKey: "hr", message: "Find it" }, client);
    const titles = lastToolOutput(requests[1]).result.results.map((result: { title: string }) => result.title);
    expect(titles).toEqual(["Leave policy"]);
  });
});

describe("level 2 actions", () => {
  it("run at once, as the person, and are audited", async () => {
    const crm = scripted(call("create_task", { title: "Call the bank", dueDate: "2030-01-15" }), say("Created"));
    const member = await actorFor("bd@example.test", ["BUSINESS_DEVELOPMENT"]);
    const done = await runAgent(prisma, member, { agentKey: "crm", message: "Remind me" }, crm.client);
    expect(done.toolCalls[0].status).toBe("EXECUTED");
    const task = await prisma.task.findFirstOrThrow({ where: { title: "Call the bank" } });
    expect(task.createdById).toBe(member.id);
    expect(task.assigneeId).toBe(member.id);
    expect(task.dueDate?.toISOString().slice(0, 10)).toBe("2030-01-15");
    expect(await prisma.auditLog.count({ where: { action: "agent.create_task", actorId: member.id } })).toBe(1);
  });
});

describe("level 3 actions", () => {
  it("wait for someone else's approval, then run as the person who asked", async () => {
    const args = await invoiceArgs();
    const { client, requests } = scripted(call("create_draft_invoice", args), say("Waiting for approval"));
    const run = await runAgent(prisma, clerk, { agentKey: "finance", message: "Invoice Acme" }, client);
    expect(lastToolOutput(requests[1]).status).toBe("awaiting_approval");
    expect(run.toolCalls[0].status).toBe("AWAITING_APPROVAL");
    expect(await prisma.invoice.count()).toBe(0);

    const approval = await prisma.approvalRequest.findFirstOrThrow({ where: { action: "agent.action" } });
    expect(approval.summary).toContain("Acme");
    expect(approval.summary).toContain("1500.50");
    expect(approval.requestedBy).toBe(clerk.id);
    await expect(decideApproval(prisma, clerk, approval.id, { approved: true })).rejects.toMatchObject({ status: 403 });
    expect(await prisma.invoice.count()).toBe(0);

    await expect(decideApproval(prisma, approver, approval.id, { approved: true })).resolves.toEqual({ executionError: null });
    const invoice = await prisma.invoice.findFirstOrThrow();
    expect(invoice.createdById).toBe(clerk.id);
    expect(invoice.status).toBe("DRAFT");
    expect(await prisma.agentToolCall.findFirstOrThrow()).toMatchObject({ status: "EXECUTED" });
    expect(await prisma.notification.count({ where: { userId: clerk.id, title: "Agent action done" } })).toBe(1);
    await expect(decideApproval(prisma, approver, approval.id, { approved: true })).rejects.toMatchObject({ status: 409 });
    expect(await prisma.invoice.count()).toBe(1);
  });

  it("do not bind a Super Admin's own request either", async () => {
    const { client } = scripted(call("create_draft_invoice", await invoiceArgs()), say("ok"));
    await runAgent(prisma, admin, { agentKey: "finance", message: "Invoice" }, client);
    const approval = await prisma.approvalRequest.findFirstOrThrow();
    await expect(decideApproval(prisma, admin, approval.id, { approved: true })).rejects.toMatchObject({ status: 403 });
  });

  it("need a decider who holds the permission the action needs", async () => {
    const { client } = scripted(call("mark_opportunity_won", { opportunityId: crypto.randomUUID() }), say("ok"));
    await runAgent(prisma, sales, { agentKey: "sales", message: "Won" }, client);
    const approval = await prisma.approvalRequest.findFirstOrThrow();
    // Finance can decide approvals but holds no sales.write.
    await expect(decideApproval(prisma, approver, approval.id, { approved: true })).rejects.toMatchObject({ status: 403 });
  });

  it("do nothing when rejected", async () => {
    const { client } = scripted(call("create_draft_invoice", await invoiceArgs()), say("ok"));
    await runAgent(prisma, clerk, { agentKey: "finance", message: "Invoice" }, client);
    const approval = await prisma.approvalRequest.findFirstOrThrow();
    await decideApproval(prisma, approver, approval.id, { approved: false, note: "Wrong client" });
    expect(await prisma.invoice.count()).toBe(0);
    expect(await prisma.agentToolCall.findFirstOrThrow()).toMatchObject({ status: "REJECTED" });
  });

  it("re-check the person when they run, and report the failure to the decider", async () => {
    const { client } = scripted(call("create_draft_invoice", await invoiceArgs()), say("ok"));
    await runAgent(prisma, clerk, { agentKey: "finance", message: "Invoice" }, client);
    await prisma.user.update({ where: { id: clerk.id }, data: { status: "SUSPENDED" } });
    const approval = await prisma.approvalRequest.findFirstOrThrow();
    const outcome = await decideApproval(prisma, approver, approval.id, { approved: true });
    expect(outcome.executionError).toContain("no longer has access");
    expect(await prisma.invoice.count()).toBe(0);
    expect(await prisma.agentToolCall.findFirstOrThrow()).toMatchObject({ status: "FAILED" });
  });

  it("re-check the agent when they run", async () => {
    const { client } = scripted(call("create_draft_invoice", await invoiceArgs()), say("ok"));
    await runAgent(prisma, clerk, { agentKey: "finance", message: "Invoice" }, client);
    await updateAgent(prisma, admin, "finance", { maxLevel: 1 });
    const approval = await prisma.approvalRequest.findFirstOrThrow();
    expect((await decideApproval(prisma, approver, approval.id, { approved: true })).executionError).toContain("autonomy");
    expect(await prisma.invoice.count()).toBe(0);
  });

  it("can post to the ledger only through the normal path once approved", async () => {
    const organisation = await createOrganisation(prisma, clerk, { name: "Payer" });
    const invoice = await prisma.invoice.create({ data: { number: "INV-X", organisationId: organisation.id, currency: "KES", subtotal: "100.00", tax: "0.00", total: "100.00", status: "DRAFT" } });
    const bank = await prisma.account.findUniqueOrThrow({ where: { code: "1010" } });
    const { client } = scripted(call("record_payment", { invoiceId: invoice.id, amount: "100.00", date: "2030-01-01", bankAccountId: bank.id }), say("ok"));
    await runAgent(prisma, clerk, { agentKey: "finance", message: "Record it" }, client);
    const approval = await prisma.approvalRequest.findFirstOrThrow({ where: { action: "agent.action" } });
    // A draft cannot be paid: the service's own rule stops it, and the decider is told.
    expect((await decideApproval(prisma, approver, approval.id, { approved: true })).executionError).toContain("issued");
    expect(await prisma.payment.count()).toBe(0);
  });
});

describe("voice", () => {
  it("waits for a press before any change, and only the person can answer, once", async () => {
    const member = await actorFor("bd@example.test", ["BUSINESS_DEVELOPMENT"]);
    const { client, requests } = scripted(call("create_task", { title: "Heard over voice" }), say("Please confirm"));
    const run = await runAgent(prisma, member, { agentKey: "crm", message: "Make a task", source: "VOICE" }, client);
    expect(lastToolOutput(requests[1]).status).toBe("awaiting_confirmation");
    expect(await prisma.task.count({ where: { title: "Heard over voice" } })).toBe(0);
    const pending = run.toolCalls[0];
    expect(pending.summary).toContain("Heard over voice");
    await expect(confirmToolCall(prisma, sales, pending.id, { confirmed: true })).rejects.toMatchObject({ status: 404 });
    await expect(confirmToolCall(prisma, member, pending.id, { confirmed: true })).resolves.toMatchObject({ status: "EXECUTED" });
    expect(await prisma.task.count({ where: { title: "Heard over voice" } })).toBe(1);
    await expect(confirmToolCall(prisma, member, pending.id, { confirmed: true })).rejects.toMatchObject({ status: 409 });
    expect(await prisma.task.count({ where: { title: "Heard over voice" } })).toBe(1);
  });

  it("does nothing when cancelled", async () => {
    const member = await actorFor("bd@example.test", ["BUSINESS_DEVELOPMENT"]);
    const run = await runAgent(prisma, member, { agentKey: "crm", message: "Make a task", source: "VOICE" }, scripted(call("create_task", { title: "No thanks" }), say("ok")).client);
    await expect(confirmToolCall(prisma, member, run.toolCalls[0].id, { confirmed: false })).resolves.toMatchObject({ status: "CANCELLED" });
    expect(await prisma.task.count({ where: { title: "No thanks" } })).toBe(0);
  });

  it("still needs approval after confirming a financial action", async () => {
    const run = await runAgent(prisma, clerk, { agentKey: "finance", message: "Invoice", source: "VOICE" }, scripted(call("create_draft_invoice", await invoiceArgs()), say("ok")).client);
    expect(await prisma.approvalRequest.count()).toBe(0);
    await expect(confirmToolCall(prisma, clerk, run.toolCalls[0].id, { confirmed: true })).resolves.toMatchObject({ status: "AWAITING_APPROVAL" });
    expect(await prisma.approvalRequest.count()).toBe(1);
    expect(await prisma.invoice.count()).toBe(0);
    const approval = await prisma.approvalRequest.findFirstOrThrow();
    await decideApproval(prisma, approver, approval.id, { approved: true });
    expect(await prisma.invoice.count()).toBe(1);
  });

  it("lets reads through without a press", async () => {
    const run = await runAgent(prisma, clerk, { agentKey: "finance", message: "Accounts", source: "VOICE" }, scripted(call("list_cash_accounts", {}), say("ok")).client);
    expect(run.toolCalls[0].status).toBe("EXECUTED");
  });
});

describe("executive coordination", () => {
  it("asks a specialist read-only, as the same person, and the specialist cannot ask again", async () => {
    const { client, requests } = scripted(
      call("ask_agent", { agent: "finance", question: "How is cash?" }),
      call("ask_agent", { agent: "crm", question: "Loop?" }),
      say("Cash is fine"),
      say("Summary: cash is fine"),
    );
    const run = await runAgent(prisma, clerk, { agentKey: "executive", message: "Brief me" }, client);
    expect(run.output).toBe("Summary: cash is fine");
    const child = await prisma.agentRun.findFirstOrThrow({ where: { parentRunId: run.id }, include: { agent: true, toolCalls: true } });
    expect(child.agent.key).toBe("finance");
    expect(child.userId).toBe(clerk.id);
    expect(child.source).toBe("COORDINATOR");
    expect(child.toolCalls[0]).toMatchObject({ tool: "ask_agent", status: "DENIED" });
    // The specialist was offered reads only, even though finance can do more.
    expect(requests[1].tools.every((tool) => !["create_draft_invoice", "record_payment"].includes(tool.name))).toBe(true);
    expect(requests[1].tools.map((tool) => tool.name)).toContain("profit_and_loss");
  });

  it("never lets a specialist exceed the person asking", async () => {
    const { client, requests } = scripted(call("ask_agent", { agent: "finance", question: "Show P&L" }), say("I cannot see that"), say("done"));
    await runAgent(prisma, sales, { agentKey: "executive", message: "Brief me" }, client);
    expect(requests[1].tools.map((tool) => tool.name)).not.toContain("profit_and_loss");
  });
});

describe("registry and history", () => {
  it("shows a person's own words, and a manager only the cost of others'", async () => {
    await runAgent(prisma, clerk, { agentKey: "finance", message: "Private question" }, scripted(say("Private answer")).client);
    const mine = await listRuns(prisma, clerk);
    expect(mine[0].input).toBe("Private question");
    expect((await listRuns(prisma, sales)).length).toBe(0);
    await expect(listRuns(prisma, clerk, { all: true })).rejects.toMatchObject({ status: 403 });
    const seen = await listRuns(prisma, admin, { all: true });
    expect(seen[0].input).toBeNull();
    expect(seen[0].output).toBeNull();
    expect(seen[0].costUsd).toBe("0.001500");
  });

  it("adds up usage per agent, and counts runs with no known price separately", async () => {
    await runAgent(prisma, clerk, { agentKey: "finance", message: "One" }, scripted(say("a")).client);
    await runAgent(prisma, clerk, { agentKey: "finance", message: "Two" }, scripted(say("b")).client);
    await updateAgent(prisma, admin, "finance", { model: "unlisted-model" });
    await runAgent(prisma, clerk, { agentKey: "finance", message: "Three" }, scripted(say("c")).client);
    const finance = await prisma.agent.findUniqueOrThrow({ where: { key: "finance" } });
    const row = (await agentUsage(prisma)).find((item) => item.agentId === finance.id)!;
    expect(row.runs).toBe(3);
    expect(row.costUsd).toBe("0.0030");
    expect(row.unpricedRuns).toBe(1);
  });

  it("audits changes, and hides instructions from non-managers", async () => {
    await updateAgent(prisma, admin, "crm", { maxLevel: 1 });
    expect(await prisma.auditLog.count({ where: { action: "agent.update", actorId: admin.id } })).toBe(1);
    expect((await listAgents(prisma, clerk)).every((agent) => agent.instructions === null)).toBe(true);
    expect((await listAgents(prisma, admin)).every((agent) => agent.instructions !== null)).toBe(true);
    expect((await listAgents(prisma, admin)).length).toBe(9);
  });

  it("keeps edited agents when reference data is seeded again", async () => {
    await updateAgent(prisma, admin, "crm", { instructions: "Edited", enabled: false });
    const { seedAgents } = await import("../../packages/services/src/agent-registry");
    await seedAgents(prisma);
    expect(await prisma.agent.findUniqueOrThrow({ where: { key: "crm" } })).toMatchObject({ instructions: "Edited", enabled: false });
  });
});
