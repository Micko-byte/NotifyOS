import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { createLead, createOrganisation } from "../../packages/services/src/crm";
import { createDraftJournal, postDraftJournal } from "../../packages/services/src/ledger";
import { loadSessionUser } from "../../packages/services/src/identity";
import { createMilestone, createProject } from "../../packages/services/src/projects";
import { profitAndLoss } from "../../packages/services/src/reports";
import { createOpportunity, moveOpportunity } from "../../packages/services/src/sales";
import { emitWorkflow } from "../../packages/services/src/workflow-events";
import { dispatchQueued, emitWeeklyReports, executeRun, listWorkflowRuns, recordHeartbeat, retryWorkflowRun, runDailyScan, WORKFLOW_HANDLERS, workflowOverview, type WorkflowHandler } from "../../packages/services/src/workflows";
import { QUEUE, queueEnqueue, redisConnection, startWorker } from "../../packages/services/src/workflow-worker";
import { formatMoney } from "../../packages/services/src/money";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();
async function actorFor(email: string, roles: string[]) {
  const user = await makeUser(prisma, email, roles);
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}
type Actor = Awaited<ReturnType<typeof actorFor>>;
let admin: Actor, sales: Actor;
const DAY = 86400000;

beforeAll(() => assertTestDatabase());
afterAll(() => prisma.$disconnect());
beforeEach(async () => {
  await resetDatabase(prisma);
  admin = await actorFor("admin@example.test", ["SUPER_ADMIN"]);
  sales = await actorFor("sales@example.test", ["BUSINESS_DEVELOPMENT"]);
});

async function queued(type: string, key = `${type}:test`, payload = {}) {
  await emitWorkflow(prisma, { type, key, payload });
  return prisma.workflowRun.findUniqueOrThrow({ where: { dedupeKey: key } });
}
const notes = (userId: string, title: string) => prisma.notification.findMany({ where: { userId, title } });

describe("events", () => {
  it("saves one run with a new lead, in the same transaction", async () => {
    const lead = await createLead(prisma, sales, { name: "Wanjiru", company: "Kilimani Ltd" });
    const runs = await prisma.workflowRun.findMany();
    expect(runs).toHaveLength(1);
    expect(runs[0]).toMatchObject({ type: "new_lead", status: "QUEUED", dedupeKey: `new_lead:${lead.id}` });
  });

  it("never needs Redis to save a lead", async () => {
    expect(process.env.REDIS_URL).toBeFalsy();
    await expect(createLead(prisma, sales, { name: "No Redis" })).resolves.toBeDefined();
  });

  it("deduplicates: the same key makes one run", async () => {
    await queued("new_lead", "same-key");
    await emitWorkflow(prisma, { type: "new_lead", key: "same-key", payload: {} });
    expect(await prisma.workflowRun.count({ where: { dedupeKey: "same-key" } })).toBe(1);
  });

  it("emits when a deal is won, and rolls back with it", async () => {
    const organisation = await createOrganisation(prisma, sales, { name: "Won Co" });
    const deal = await createOpportunity(prisma, sales, { title: "Big deal", organisationId: organisation.id, value: "1000.00" });
    await prisma.taxRate.updateMany({ data: { isDefault: false } });
    await expect(moveOpportunity(prisma, sales, deal.id, { stage: "WON" })).rejects.toThrow();
    expect(await prisma.workflowRun.count({ where: { type: "opportunity_won" } })).toBe(0);
    await prisma.taxRate.updateMany({ where: { code: "VAT16" }, data: { isDefault: true } });
    await moveOpportunity(prisma, sales, deal.id, { stage: "WON" });
    expect(await prisma.workflowRun.count({ where: { type: "opportunity_won" } })).toBe(1);
  });
});

describe("the seven workflows", () => {
  it("new lead: creates a follow-up and tells the owner", async () => {
    const lead = await createLead(prisma, sales, { name: "Wanjiru" });
    const run = await prisma.workflowRun.findFirstOrThrow({ where: { type: "new_lead" } });
    expect(await executeRun(prisma, run.id)).toEqual({ status: "SUCCEEDED" });
    const activity = await prisma.activity.findFirstOrThrow({ where: { leadId: lead.id } });
    expect(activity.subject).toContain("Wanjiru");
    expect(await notes(sales.id, "New lead")).toHaveLength(1);
    expect(await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({ status: "SUCCEEDED", attempts: 1 });
    expect(await prisma.auditLog.count({ where: { action: "workflow.succeeded", entityId: run.id } })).toBe(1);
  });

  it("opportunity won: creates a kick-off task and tells the owner and finance", async () => {
    const finance = await actorFor("finance@example.test", ["FINANCE"]);
    const organisation = await createOrganisation(prisma, sales, { name: "Won Co" });
    const deal = await createOpportunity(prisma, sales, { title: "Big deal", organisationId: organisation.id, value: "1000.00" });
    await moveOpportunity(prisma, sales, deal.id, { stage: "WON" });
    const run = await prisma.workflowRun.findFirstOrThrow({ where: { type: "opportunity_won" } });
    expect((await executeRun(prisma, run.id)).status).toBe("SUCCEEDED");
    expect(await prisma.task.count({ where: { title: "Kick off Big deal", priority: "HIGH" } })).toBe(1);
    expect(await notes(sales.id, "Deal won")).toHaveLength(1);
    const [note] = await notes(finance.id, "Deal won");
    expect(note.body).toContain("waiting for approval");
    expect(note.body).not.toContain("1,000");
  });

  it("overdue invoice: found by the daily scan, repeated weekly, and goes internal only with no amount", async () => {
    const finance = await actorFor("finance@example.test", ["FINANCE"]);
    const organisation = await createOrganisation(prisma, sales, { name: "Late Payer" });
    const invoice = await prisma.invoice.create({ data: { number: "INV-LATE", organisationId: organisation.id, currency: "KES", subtotal: "100.00", tax: "0.00", total: "100.00", status: "ISSUED", dueAt: new Date(Date.now() - 5 * DAY) } });
    await runDailyScan(prisma);
    await runDailyScan(prisma);
    const runs = await prisma.workflowRun.findMany({ where: { type: "overdue_invoice" } });
    expect(runs).toHaveLength(1);
    await executeRun(prisma, runs[0].id);
    const [note] = await notes(finance.id, "Invoice overdue");
    expect(note.body).toContain("INV-LATE");
    expect(note.body).toContain("5 days");
    expect(note.body).not.toContain("100");
    await prisma.invoice.update({ where: { id: invoice.id }, data: { status: "PAID" } });
    await runDailyScan(prisma, new Date(Date.now() + 8 * DAY));
    expect(await prisma.workflowRun.count({ where: { type: "overdue_invoice" } })).toBe(1);
  });

  it("overdue invoice: skips one paid since the scan", async () => {
    const organisation = await createOrganisation(prisma, sales, { name: "Paid Co" });
    const invoice = await prisma.invoice.create({ data: { number: "INV-PAID", organisationId: organisation.id, currency: "KES", subtotal: "1.00", tax: "0.00", total: "1.00", status: "PAID", dueAt: new Date(Date.now() - DAY) } });
    const run = await queued("overdue_invoice", "x", { invoiceId: invoice.id });
    await executeRun(prisma, run.id);
    expect((await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })).output).toEqual({ skipped: "No longer overdue" });
  });

  it("project deadline: warns the owner once about a project and a milestone", async () => {
    const organisation = await createOrganisation(prisma, sales, { name: "Client" });
    const soon = new Date(Date.now() + 2 * DAY);
    const project = await createProject(prisma, admin, { name: "Launch", organisationId: organisation.id, ownerId: sales.id, dueDate: soon });
    await createMilestone(prisma, admin, project.id, { name: "Beta", dueDate: soon });
    await runDailyScan(prisma);
    await runDailyScan(prisma);
    const runs = await prisma.workflowRun.findMany({ where: { type: "project_deadline" } });
    expect(runs).toHaveLength(2);
    for (const run of runs) await executeRun(prisma, run.id);
    const bodies = (await notes(sales.id, "Deadline coming up")).map((note) => note.body).join(" ");
    expect(bodies).toContain("Beta on Launch");
  });

  it("marketing campaign: tells the owner before it starts and after it ends", async () => {
    await prisma.campaign.create({ data: { name: "Starting", status: "PLANNED", ownerId: sales.id, startDate: new Date(Date.now() + DAY) } });
    await prisma.campaign.create({ data: { name: "Ended", status: "ACTIVE", ownerId: sales.id, endDate: new Date(Date.now() - 3600000) } });
    await runDailyScan(prisma);
    await runDailyScan(prisma);
    const runs = await prisma.workflowRun.findMany({ where: { type: "marketing_campaign" } });
    expect(runs).toHaveLength(2);
    for (const run of runs) await executeRun(prisma, run.id);
    const bodies = (await notes(sales.id, "Campaign update")).map((note) => note.body).join(" ");
    expect(bodies).toContain("Starting starts");
    expect(bodies).toContain("Ended has ended");
  });

  it("partnership follow-up: tells the owner when due, and not before", async () => {
    const due = await prisma.partner.create({ data: { name: "Due Partner", nameKey: "due", ownerId: sales.id, nextFollowUpAt: new Date(Date.now() - DAY) } });
    await prisma.partner.create({ data: { name: "Later", nameKey: "later", ownerId: sales.id, nextFollowUpAt: new Date(Date.now() + 9 * DAY) } });
    await runDailyScan(prisma);
    const runs = await prisma.workflowRun.findMany({ where: { type: "partnership_follow_up" } });
    expect(runs).toHaveLength(1);
    expect(runs[0].payload).toEqual({ partnerId: due.id });
    await executeRun(prisma, runs[0].id);
    expect(await notes(sales.id, "Partner follow-up due")).toHaveLength(1);
  });

  it("weekly report: figures match posted journals, limited to each person's role, and it works without OpenAI", async () => {
    const finance = await actorFor("finance@example.test", ["FINANCE"]);
    const pm = await actorFor("pm@example.test", ["PROJECT_MANAGER"]);
    const accounts = await prisma.account.findMany({ where: { code: { in: ["1010", "4000"] } } });
    const id = (code: string) => accounts.find((account) => account.code === code)!.id;
    const now = new Date();
    const journal = await createDraftJournal(prisma, finance, { date: now, description: "Sale", lines: [{ accountId: id("1010"), debit: "4321.10", credit: "0" }, { accountId: id("4000"), debit: "0", credit: "4321.10" }] });
    await postDraftJournal(prisma, finance, journal.id);

    await emitWeeklyReports(prisma);
    await emitWeeklyReports(prisma);
    const runs = await prisma.workflowRun.findMany({ where: { type: "weekly_report" } });
    expect(new Set(runs.map((run) => (run.payload as { userId: string }).userId))).toEqual(new Set([admin.id, sales.id, finance.id, pm.id]));
    for (const run of runs) expect((await executeRun(prisma, run.id)).status).toBe("SUCCEEDED");

    const pnl = await profitAndLoss(prisma, { from: new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)), to: now });
    const [financeReport] = await notes(finance.id, "Weekly executive report");
    expect(financeReport.body).toContain(`revenue ${formatMoney(pnl.revenue.total, "KES")}`);
    const [pmReport] = await notes(pm.id, "Weekly executive report");
    expect(pmReport.body).not.toContain("4,321");
    expect(pmReport.body).not.toContain("revenue");
    const run = runs.find((item) => (item.payload as { userId: string }).userId === finance.id)!;
    expect((await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })).output).toMatchObject({ commentary: false, note: expect.stringContaining("OPENAI_API_KEY") });
  });
});

describe("failure handling", () => {
  const failing: Record<string, WorkflowHandler> = {
    bad: {
      label: "Bad",
      async run(tx) {
        // Written, then rolled back by the failure below. A retry must not repeat it.
        await tx.notification.create({ data: { userId: (await tx.user.findFirstOrThrow()).id, title: "Half done" } });
        throw new Error("Something broke");
      },
    },
  };

  it("retries, keeps nothing from a failed attempt, and then goes to the dead letters and tells managers", async () => {
    const run = await queued("bad");
    for (let attempt = 1; attempt < run.maxAttempts; attempt++) {
      expect(await executeRun(prisma, run.id, { handlers: failing })).toEqual({ status: "RETRYING", error: "Something broke" });
    }
    expect(await notes(admin.id, "Workflow failed")).toHaveLength(0);
    expect((await executeRun(prisma, run.id, { handlers: failing })).status).toBe("DEAD");
    expect(await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({ status: "DEAD", attempts: 5, lastError: "Something broke" });
    expect(await prisma.notification.count({ where: { title: "Half done" } })).toBe(0);
    const [note] = await notes(admin.id, "Workflow failed");
    expect(note.body).toContain("Something broke");
    expect(await notes(sales.id, "Workflow failed")).toHaveLength(0);
    expect(await prisma.auditLog.count({ where: { action: "workflow.dead", entityId: run.id } })).toBe(1);
  });

  it("ignores a duplicate delivery of a finished or running run", async () => {
    const lead = await createLead(prisma, sales, { name: "Twice" });
    const run = await prisma.workflowRun.findFirstOrThrow({ where: { dedupeKey: `new_lead:${lead.id}` } });
    await executeRun(prisma, run.id);
    expect(await executeRun(prisma, run.id)).toEqual({ status: "SKIPPED" });
    expect(await prisma.activity.count({ where: { leadId: lead.id } })).toBe(1);
    const racing = await queued("new_lead", "race", { leadId: lead.id });
    const outcomes = await Promise.all([executeRun(prisma, racing.id), executeRun(prisma, racing.id)]);
    expect(outcomes.filter((outcome) => outcome.status === "SKIPPED")).toHaveLength(1);
  });

  it("times out a slow run and rolls it back", async () => {
    const slow: Record<string, WorkflowHandler> = { slow: { label: "Slow", async run(tx) {
      await tx.notification.create({ data: { userId: admin.id, title: "Slow write" } });
      await new Promise((resolve) => setTimeout(resolve, 1500));
    } } };
    const run = await queued("slow");
    const outcome = await executeRun(prisma, run.id, { handlers: slow, timeoutMs: 300 });
    expect(outcome.status).toBe("RETRYING");
    expect(outcome.error).toContain("Timed out");
    await new Promise((resolve) => setTimeout(resolve, 1800));
    expect(await prisma.notification.count({ where: { title: "Slow write" } })).toBe(0);
  });

  it("fails clearly on an unknown type", async () => {
    const run = await queued("does_not_exist");
    expect((await executeRun(prisma, run.id)).error).toContain("No handler");
  });

  it("keeps database details out of stored errors", async () => {
    const leaky: Record<string, WorkflowHandler> = { leaky: { label: "Leaky", async run(tx) { await tx.lead.create({ data: { id: "not-a-uuid", name: "secret-value" } }); } } };
    const run = await queued("leaky");
    const outcome = await executeRun(prisma, run.id, { handlers: leaky });
    expect(outcome.error).not.toContain("secret-value");
  });

  it("a manual retry puts a failed run back through the queue, audited, and only a failed run", async () => {
    const run = await queued("bad");
    await prisma.workflowRun.update({ where: { id: run.id }, data: { status: "DEAD", attempts: 5 } });
    await retryWorkflowRun(prisma, admin, run.id);
    expect(await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })).toMatchObject({ status: "QUEUED", attempts: 0, dispatchCount: 1 });
    expect(await prisma.auditLog.count({ where: { action: "workflow.retry", actorId: admin.id } })).toBe(1);
    await expect(retryWorkflowRun(prisma, admin, run.id)).rejects.toMatchObject({ status: 409 });
    await expect(retryWorkflowRun(prisma, admin, crypto.randomUUID())).rejects.toMatchObject({ status: 404 });
  });
});

describe("dispatching to the queue", () => {
  it("hands over waiting runs once, with a job id that changes on a manual retry", async () => {
    const run = await queued("new_lead");
    const sent: { id: string; jobId: string; attempts: number }[] = [];
    await dispatchQueued(prisma, async (item) => { sent.push(item); });
    await dispatchQueued(prisma, async (item) => { sent.push(item); });
    expect(sent).toEqual([{ id: run.id, jobId: `${run.id}-0`, attempts: 5 }]);
    expect((await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe("DISPATCHED");
    await prisma.workflowRun.update({ where: { id: run.id }, data: { status: "DEAD" } });
    await retryWorkflowRun(prisma, admin, run.id);
    await dispatchQueued(prisma, async (item) => { sent.push(item); });
    expect(sent[1].jobId).toBe(`${run.id}-1`);
  });

  it("leaves work waiting when the queue is down", async () => {
    const run = await queued("new_lead");
    await expect(dispatchQueued(prisma, async () => { throw new Error("Redis is down"); })).rejects.toThrow("Redis is down");
    expect((await prisma.workflowRun.findUniqueOrThrow({ where: { id: run.id } })).status).toBe("QUEUED");
  });

  it("recovers a run whose worker died, and gives up once out of attempts", async () => {
    const old = new Date(Date.now() - 3600000);
    const run = await queued("new_lead", "dead-worker");
    await prisma.workflowRun.update({ where: { id: run.id }, data: { status: "RUNNING", startedAt: old, attempts: 1 } });
    const spent = await queued("new_lead", "dead-worker-2");
    await prisma.workflowRun.update({ where: { id: spent.id }, data: { status: "RUNNING", startedAt: old, attempts: 5 } });
    const sent: string[] = [];
    const result = await dispatchQueued(prisma, async (item) => { sent.push(item.jobId); });
    expect(result.recovered).toBe(2);
    expect(sent).toEqual([`${run.id}-1`]);
    expect(await prisma.workflowRun.findUniqueOrThrow({ where: { id: spent.id } })).toMatchObject({ status: "DEAD" });
    expect(await notes(admin.id, "Workflow failed")).toHaveLength(1);
  });

  it("reports whether the worker is alive", async () => {
    expect((await workflowOverview(prisma)).worker).toEqual({ lastSeen: null, running: false });
    expect((await workflowOverview(prisma)).redisConfigured).toBe(false);
    await recordHeartbeat(prisma);
    expect((await workflowOverview(prisma)).worker.running).toBe(true);
    expect((await workflowOverview(prisma, new Date(Date.now() + 120000))).worker.running).toBe(false);
  });

  it("lists every workflow type the brief asks for", async () => {
    expect(Object.keys(WORKFLOW_HANDLERS).sort()).toEqual(["marketing_campaign", "new_lead", "opportunity_won", "overdue_invoice", "partnership_follow_up", "project_deadline", "weekly_report"]);
    await queued("new_lead");
    expect((await listWorkflowRuns(prisma, { status: "QUEUED" }))[0].label).toBe("New lead");
    expect(await listWorkflowRuns(prisma, { status: "DEAD" })).toEqual([]);
  });
});

// Needs a real Redis, which is not installed here. Give a throwaway one with TEST_REDIS_URL to run these; its data is wiped.
describe.skipIf(!process.env.TEST_REDIS_URL)("through a real BullMQ and Redis", () => {
  it("a lead goes from the database through the queue and is processed once", async () => {
    const connection = redisConnection(process.env.TEST_REDIS_URL);
    const worker = await startWorker(prisma, { connection, dispatchIntervalMs: 200, log: () => undefined });
    try {
      await worker.queue.obliterate({ force: true });
      const lead = await createLead(prisma, sales, { name: "Through Redis" });
      await expect.poll(async () => (await prisma.workflowRun.findFirstOrThrow({ where: { dedupeKey: `new_lead:${lead.id}` } })).status, { timeout: 20000 }).toBe("SUCCEEDED");
      expect(await prisma.activity.count({ where: { leadId: lead.id } })).toBe(1);
      expect(QUEUE).toBe(worker.queue.name);
      expect(typeof queueEnqueue(worker.queue)).toBe("function");
    } finally {
      await worker.stop();
    }
  });
});
