import { expect, test, type Browser, type Page } from "@playwright/test";
import { PrismaClient } from "@prisma/client";
import { executeRun } from "../../packages/services/src/workflows";
import { E2E_PASSWORD } from "./global-setup";

// OpenAI is replaced by tests/e2e/openai-stub.ts here. Everything on our side is real: routes, permissions, database, approvals.
const FINANCE = "shell-finance@notify.test";
const ADMIN = "shell-admin@notify.test";
const SALES = "shell-sales@notify.test";
const MEMBER = "shell-member@notify.test";
const ORIGIN = { Origin: "http://localhost:3100" };
const prisma = new PrismaClient();
test.afterAll(() => prisma.$disconnect());

async function login(page: Page, email: string) {
  await page.goto("/login");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Password").fill(E2E_PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { name: /Welcome/ })).toBeVisible();
}

async function asUser(browser: Browser, email: string) {
  const context = await browser.newContext({ baseURL: "http://localhost:3100" });
  const page = await context.newPage();
  await login(page, email);
  return { page, close: () => context.close() };
}

async function ask(page: Page, agent: string, message: string) {
  const chat = page.getByTestId("agent-chat");
  await chat.getByLabel("Agent", { exact: true }).selectOption(agent);
  await chat.getByLabel("Message to Sekani").fill(message);
  await chat.getByRole("button", { name: "Send" }).click();
  return chat;
}

test("a person chats with an agent, and the reply comes from the model", async ({ page }) => {
  await login(page, SALES);
  await page.goto("/ai");
  const chat = await ask(page, "crm", "What is new today?");
  await expect(chat.getByTestId("turn-agent")).toContainText("Stub reply to: What is new today?");
  await page.goto("/ai/runs");
  const run = page.getByTestId("agent-run").filter({ hasText: "What is new today?" });
  await expect(run).toContainText("CRM agent");
  await expect(run).toContainText("USD 0.000165");
});

test("a level 2 action runs for the person, and shows what happened", async ({ page }) => {
  await login(page, SALES);
  await page.goto("/ai");
  const title = `Agent task ${Date.now()}`;
  const chat = await ask(page, "crm", `Please make a task called ${title}`);
  await expect(chat.getByTestId("tool-call").filter({ hasText: "create task" })).toHaveAttribute("data-status", "EXECUTED");
  await page.goto("/tasks");
  await expect(page.getByText(title).first()).toBeVisible();
});

test("a role without the tool is refused, whatever the agent is asked", async ({ page }) => {
  await login(page, SALES);
  const organisations = await (await page.request.get("/api/v1/organisations")).json();
  const organisation = organisations.data.items?.[0]?.id ?? "7f0c7a1e-1111-4111-8111-111111111111";
  await page.goto("/ai");
  const chat = await ask(page, "finance", `Create an invoice organisation ${organisation}`);
  await expect(chat.getByTestId("turn-agent")).toContainText("no create_draft_invoice tool");
  expect(await prisma.approvalRequest.count({ where: { action: "agent.action", summary: { contains: "Agent work" }, requester: { email: SALES } } })).toBe(0);
});

test("a financial action waits for someone else, and the requester cannot approve it", async ({ page, browser }) => {
  await login(page, FINANCE);
  const setup = await asUser(browser, ADMIN);
  const created = await setup.page.request.post("/api/v1/organisations", { headers: ORIGIN, data: { name: `Agent Client ${Date.now()}` } });
  const organisation = (await created.json()).data;
  await setup.close();
  const invoicesFor = () => prisma.invoice.count({ where: { organisationId: organisation.id } });

  await page.goto("/ai");
  const chat = await ask(page, "finance", `Create an invoice organisation ${organisation.id}`);
  const pending = chat.getByTestId("tool-call").filter({ hasText: "create draft invoice" });
  await expect(pending).toHaveAttribute("data-status", "AWAITING_APPROVAL");
  await expect(chat.getByTestId("turn-agent")).toContainText("Not done yet");
  expect(await invoicesFor()).toBe(0);

  // The requester sees it, cannot decide it, and the API refuses too.
  await page.goto("/approvals");
  const own = page.getByTestId("approval-pending").filter({ hasText: organisation.name });
  await expect(own).toContainText("Your request: someone else must decide");
  const approval = await prisma.approvalRequest.findFirstOrThrow({ where: { action: "agent.action", summary: { contains: organisation.name } } });
  expect((await page.request.post(`/api/v1/approvals/${approval.id}/decide`, { headers: ORIGIN, data: { approved: true } })).status()).toBe(403);
  expect(await invoicesFor()).toBe(0);

  const admin = await asUser(browser, ADMIN);
  await admin.page.goto("/approvals");
  const row = admin.page.getByTestId("approval-pending").filter({ hasText: organisation.name });
  await expect(row).toContainText("Finance agent");
  await row.getByRole("button", { name: "Approve" }).click();
  await expect(row).toHaveCount(0);
  await admin.close();

  await expect.poll(invoicesFor).toBe(1);
  const invoice = await prisma.invoice.findFirstOrThrow({ where: { organisationId: organisation.id }, include: { createdBy: true } });
  expect(invoice.status).toBe("DRAFT");
  expect(invoice.createdBy?.email).toBe(FINANCE);
  await page.goto("/ai/runs");
  await expect(page.getByTestId("agent-run").filter({ hasText: organisation.id }).locator('[data-status="EXECUTED"]')).toBeVisible();
});

test("managers can change an agent and see usage, others cannot", async ({ page }) => {
  await login(page, ADMIN);
  await page.goto("/ai/agents");
  const card = page.getByTestId("agent-marketing");
  await expect(card).toContainText("Level 2");
  await card.getByRole("button", { name: "Edit" }).click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Highest autonomy level").selectOption("1");
  await dialog.getByRole("button", { name: "Save" }).click();
  await expect(card).toContainText("Level 1");
  expect(await prisma.auditLog.count({ where: { action: "agent.update" } })).toBeGreaterThan(0);
  const restore = await page.request.patch("/api/v1/agents/marketing", { headers: ORIGIN, data: { maxLevel: 2 } });
  expect(restore.status()).toBe(200);
});

test("roles without agents are refused on the page and the API", async ({ page }) => {
  await login(page, MEMBER);
  await page.goto("/ai");
  await expect(page).toHaveURL(/\/forbidden/);
  expect((await page.request.post("/api/v1/agents/crm/runs", { headers: ORIGIN, data: { message: "Hi" } })).status()).toBe(403);
  expect((await page.request.get("/api/v1/agents")).status()).toBe(403);
  const speak = await page.request.post("/api/v1/voice/speak", { headers: ORIGIN, data: { text: "Hi" } });
  expect(speak.status()).toBe(403);
});

test("someone with agents but not management cannot edit agents or see everyone's runs", async ({ page }) => {
  await login(page, SALES);
  await page.goto("/ai/agents");
  await expect(page).toHaveURL(/\/forbidden/);
  expect((await page.request.patch("/api/v1/agents/crm", { headers: ORIGIN, data: { maxLevel: 3 } })).status()).toBe(403);
  expect((await page.request.get("/api/v1/agents/runs?all=true")).status()).toBe(403);
});

test.describe("voice, with a fake microphone", () => {
  test("the mic is on every page, shows its states, and a spoken change waits for a press", async ({ page }) => {
    await login(page, SALES);
    await page.goto("/crm");
    await page.getByTestId("voice-toggle").click();
    const panel = page.getByTestId("voice-panel");
    await expect(panel.getByTestId("voice-status")).toContainText("Press the microphone");

    await panel.getByRole("button", { name: "Start talking" }).click();
    await expect(panel.getByTestId("voice-status")).toContainText("Listening");
    await panel.getByRole("button", { name: "Stop recording" }).click();

    await expect(panel.getByTestId("voice-transcript")).toHaveText("Please create a task called Voice task");
    const call = panel.getByTestId("tool-call");
    await expect(call).toHaveAttribute("data-status", "AWAITING_CONFIRMATION");
    await expect(call).toContainText("Voice task");
    // Unconfirmed, so nothing has been created.
    expect(await prisma.task.count({ where: { title: "Voice task" } })).toBe(0);
    await call.getByRole("button", { name: "Confirm" }).click();
    await expect(call).toHaveAttribute("data-status", "EXECUTED");
    expect(await prisma.task.count({ where: { title: "Voice task" } })).toBe(1);
  });

  test("recording releases the microphone when it ends", async ({ page }) => {
    await login(page, SALES);
    await page.addInitScript(() => {
      const original = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
      navigator.mediaDevices.getUserMedia = async (constraints) => {
        const stream = await original(constraints);
        (window as unknown as { recordedStream: MediaStream }).recordedStream = stream;
        return stream;
      };
    });
    await page.goto("/crm");
    await page.getByTestId("voice-toggle").click();
    const panel = page.getByTestId("voice-panel");
    await panel.getByRole("button", { name: "Start talking" }).click();
    await expect(panel.getByTestId("voice-status")).toContainText("Listening");
    const liveBefore = await page.evaluate(() => (window as unknown as { recordedStream: MediaStream }).recordedStream.getTracks().every((track) => track.readyState === "live"));
    expect(liveBefore).toBe(true);
    await panel.getByRole("button", { name: "Stop recording" }).click();
    await expect(panel.getByTestId("voice-transcript")).toBeVisible();
    const ended = await page.evaluate(() => (window as unknown as { recordedStream: MediaStream }).recordedStream.getTracks().every((track) => track.readyState === "ended"));
    expect(ended).toBe(true);
  });
});

test("a blocked microphone explains itself, and typing still works", async ({ page }) => {
  await login(page, SALES);
  await page.addInitScript(() => {
    navigator.mediaDevices.getUserMedia = async () => { throw new DOMException("Denied", "NotAllowedError"); };
  });
  await page.goto("/crm");
  await page.getByTestId("voice-toggle").click();
  const panel = page.getByTestId("voice-panel");
  await panel.getByRole("button", { name: "Start talking" }).click();
  await expect(panel.getByText("Microphone access is blocked")).toBeVisible();
  await panel.getByLabel("Type instead of speaking").fill("Hello by typing");
  await panel.getByRole("button", { name: "Send" }).click();
  await expect(panel.getByTestId("voice-reply")).toContainText("Stub reply to: Hello by typing");
});

test("the API refuses an unsupported audio type", async ({ page }) => {
  await login(page, SALES);
  const response = await page.request.post("/api/v1/voice/transcribe", { headers: ORIGIN, multipart: { file: { name: "x.html", mimeType: "text/html", buffer: Buffer.from("<script>") } } });
  expect(response.status()).toBe(415);
});

test.describe("workflows screen", () => {
  test("says the worker is off, shows queued work, and retries a failed run", async ({ page }) => {
    await login(page, ADMIN);
    const name = `Workflow Lead ${Date.now()}`;
    const created = await page.request.post("/api/v1/leads", { headers: ORIGIN, data: { name } });
    expect(created.status()).toBe(201);
    const lead = (await created.json()).data;
    const dedupeKey = `new_lead:${lead.id}`;

    await page.goto("/admin/workflows");
    await expect(page.getByTestId("worker-stopped")).toContainText("REDIS_URL is not set");
    await expect(page.getByTestId("workflow-run").first()).toBeVisible();
    const run = await prisma.workflowRun.findUniqueOrThrow({ where: { dedupeKey } });
    expect(run.status).toBe("QUEUED");

    // What the worker does for each job, with the queue itself left out because this machine has no Redis.
    await executeRun(prisma, run.id);
    await page.goto(`/admin/workflows?status=SUCCEEDED`);
    await expect(page.getByTestId("workflow-run").first()).toHaveAttribute("data-status", "SUCCEEDED");
    expect(await prisma.activity.count({ where: { leadId: lead.id } })).toBe(1);

    await prisma.workflowRun.update({ where: { id: run.id }, data: { status: "DEAD", attempts: 5, lastError: "Example failure" } });
    await page.goto("/admin/workflows?status=DEAD");
    const dead = page.getByTestId("workflow-run").filter({ hasText: "Example failure" });
    await dead.getByRole("button", { name: "Retry" }).click();
    await expect(dead).toHaveCount(0);
    expect((await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe("QUEUED");
  });

  test("is closed to everyone without workflows.manage", async ({ page }) => {
    await login(page, FINANCE);
    await page.goto("/admin/workflows");
    await expect(page).toHaveURL(/\/forbidden/);
    expect((await page.request.get("/api/v1/workflows/runs")).status()).toBe(403);
    expect((await page.request.post(`/api/v1/workflows/runs/${crypto.randomUUID()}/retry`, { headers: ORIGIN })).status()).toBe(403);
  });
});
