import { Prisma, type PrismaClient, type WorkflowRun } from "@prisma/client";
import { runAgent } from "./agent-runner";
import { audit } from "./audit";
import { executiveDashboard } from "./dashboard";
import { AppError, conflict, notFound } from "./errors";
import { loadSessionUser } from "./identity";
import { formatMoney } from "./money";
import { notify } from "./notifications";
import { openAiConfigured } from "./openai";
import { hasPermission, type AuthUser } from "./rbac";
import { emitWorkflow } from "./workflow-events";

type Tx = Prisma.TransactionClient;
export type WorkflowHandler = {
  label: string;
  timeoutMs?: number;
  /** Slow work outside the transaction, such as calling OpenAI. Its result goes to `run`. */
  prepare?: (db: PrismaClient, payload: never, now: Date) => Promise<unknown>;
  /** All-or-nothing, so a retry can never repeat a notification or a task. */
  run: (tx: Tx, payload: never, prepared: unknown, now: Date) => Promise<Prisma.InputJsonValue | void>;
};

const DAY = 86400000;
const DEFAULT_TIMEOUT_MS = 60000;
const date = (value: Date) => value.toISOString().slice(0, 10);

export async function usersWithPermission(tx: Tx | PrismaClient, permission: string) {
  const users = await tx.user.findMany({
    where: { status: "ACTIVE", roles: { some: { role: { permissions: { some: { permission: { key: { in: ["*", permission] } } } } } } } },
    select: { id: true },
  });
  return users.map((user) => user.id);
}

async function notifyAll(tx: Tx, userIds: Iterable<string | null | undefined>, message: { title: string; body?: string; href?: string }) {
  const unique = new Set([...userIds].filter((id): id is string => Boolean(id)));
  for (const userId of unique) await notify(tx, { userId, ...message });
  return unique.size;
}

// Amounts stay out of these messages: figures people read come from reports and posted journals. The link goes to the record.
export const WORKFLOW_HANDLERS: Record<string, WorkflowHandler> = {
  new_lead: {
    label: "New lead",
    async run(tx, payload: { leadId: string }, _prepared, now) {
      const lead = await tx.lead.findUnique({ where: { id: payload.leadId } });
      if (!lead || lead.archivedAt) return { skipped: "Lead no longer exists" };
      const owners = lead.ownerId ? [lead.ownerId] : await usersWithPermission(tx, "crm.write");
      const activity = owners[0] ? await tx.activity.create({ data: { type: "TASK", subject: `First contact with ${lead.name}`, leadId: lead.id, dueAt: new Date(now.getTime() + DAY), createdById: owners[0] } }) : null;
      const notified = await notifyAll(tx, owners, { title: "New lead", body: `${lead.name}${lead.company ? ` at ${lead.company}` : ""}. A first-contact follow-up is due tomorrow.`, href: "/crm/leads" });
      return { activityId: activity?.id ?? null, notified };
    },
  },
  opportunity_won: {
    label: "Opportunity won",
    async run(tx, payload: { opportunityId: string }, _prepared, now) {
      const opportunity = await tx.opportunity.findUnique({ where: { id: payload.opportunityId }, include: { project: true, invoice: { select: { number: true } } } });
      if (!opportunity || opportunity.stage !== "WON") return { skipped: "Deal is no longer won" };
      const owner = opportunity.project?.ownerId ?? opportunity.ownerId;
      const task = opportunity.project ? await tx.task.create({ data: { title: `Kick off ${opportunity.project.name}`, projectId: opportunity.project.id, assigneeId: owner, dueDate: new Date(now.getTime() + 3 * DAY), priority: "HIGH" } }) : null;
      const notified = await notifyAll(tx, [owner, ...await usersWithPermission(tx, "finance.approve")], { title: "Deal won", body: `${opportunity.title} is won.${opportunity.invoice ? ` Invoice ${opportunity.invoice.number} is waiting for approval.` : ""}`, href: opportunity.project ? `/projects/${opportunity.project.id}` : "/sales" });
      return { taskId: task?.id ?? null, notified };
    },
  },
  overdue_invoice: {
    label: "Overdue invoice",
    async run(tx, payload: { invoiceId: string }, _prepared, now) {
      const invoice = await tx.invoice.findUnique({ where: { id: payload.invoiceId }, include: { organisation: { select: { name: true } } } });
      if (!invoice || !["ISSUED", "PARTIALLY_PAID"].includes(invoice.status) || !invoice.dueAt || invoice.dueAt >= now) return { skipped: "No longer overdue" };
      const days = Math.floor((now.getTime() - invoice.dueAt.getTime()) / DAY);
      // Internal only: no message goes to the client from here.
      const notified = await notifyAll(tx, await usersWithPermission(tx, "finance.write"), { title: "Invoice overdue", body: `${invoice.number} to ${invoice.organisation.name} is ${days} days overdue.`, href: `/finance/invoices/${invoice.id}` });
      return { notified, days };
    },
  },
  project_deadline: {
    label: "Project deadline",
    async run(tx, payload: { kind: "project" | "milestone"; id: string }) {
      const project = payload.kind === "project"
        ? await tx.project.findUnique({ where: { id: payload.id } })
        : (await tx.milestone.findUnique({ where: { id: payload.id }, select: { project: true } }))?.project;
      const milestone = payload.kind === "milestone" ? await tx.milestone.findUnique({ where: { id: payload.id } }) : null;
      const dueDate = milestone ? milestone.dueDate : project?.dueDate;
      if (!project || !dueDate) return { skipped: "No deadline" };
      if (milestone?.completedAt || !["PLANNING", "ACTIVE", "ON_HOLD"].includes(project.status)) return { skipped: "Already finished" };
      const notified = await notifyAll(tx, project.ownerId ? [project.ownerId] : await usersWithPermission(tx, "projects.write"), { title: "Deadline coming up", body: `${milestone ? `${milestone.name} on ${project.name}` : project.name} is due ${date(dueDate)}.`, href: `/projects/${project.id}` });
      return { notified };
    },
  },
  marketing_campaign: {
    label: "Marketing campaign",
    async run(tx, payload: { campaignId: string; moment: "starting" | "ended" }) {
      const campaign = await tx.campaign.findUnique({ where: { id: payload.campaignId } });
      if (!campaign) return { skipped: "Campaign no longer exists" };
      const body = payload.moment === "starting" ? `${campaign.name} starts ${campaign.startDate ? date(campaign.startDate) : "soon"}. Check its content is ready.` : `${campaign.name} has ended. Review its results.`;
      const notified = await notifyAll(tx, campaign.ownerId ? [campaign.ownerId] : await usersWithPermission(tx, "marketing.write"), { title: "Campaign update", body, href: `/marketing/${campaign.id}` });
      return { notified };
    },
  },
  partnership_follow_up: {
    label: "Partnership follow-up",
    async run(tx, payload: { partnerId: string }, _prepared, now) {
      const partner = await tx.partner.findUnique({ where: { id: payload.partnerId } });
      if (!partner || partner.archivedAt || !partner.nextFollowUpAt || partner.nextFollowUpAt > now) return { skipped: "No follow-up due" };
      const notified = await notifyAll(tx, partner.ownerId ? [partner.ownerId] : await usersWithPermission(tx, "partnerships.write"), { title: "Partner follow-up due", body: `${partner.name} was due a follow-up on ${date(partner.nextFollowUpAt)}.`, href: `/partnerships/${partner.id}` });
      return { notified };
    },
  },
  weekly_report: {
    label: "Weekly executive report",
    timeoutMs: 240000,
    prepare: async (db, payload: { userId: string }) => {
      const record = await db.user.findUnique({ where: { id: payload.userId }, select: { sessionVersion: true } });
      const user = record && await loadSessionUser(db, payload.userId, record.sessionVersion);
      if (!user || !hasPermission(user, "dashboard.read")) return null;
      return { body: weeklyBody(await executiveDashboard(db, user, { period: "month" })), commentary: await briefing(db, user) };
    },
    async run(tx, payload: { userId: string }, prepared) {
      const report = prepared as { body: string; commentary: { text: string | null; note: string | null } } | null;
      if (!report) return { skipped: "This person no longer has dashboard access" };
      await notify(tx, { userId: payload.userId, title: "Weekly executive report", body: [report.body, report.commentary.text].filter(Boolean).join("\n\n"), href: "/dashboard" });
      return { commentary: Boolean(report.commentary.text), note: report.commentary.note };
    },
  },
};

function weeklyBody(data: Awaited<ReturnType<typeof executiveDashboard>>) {
  const lines: string[] = [];
  if (data.finance) {
    const kes = (amount: string) => formatMoney(amount, "KES");
    lines.push(`This month from posted journals: revenue ${kes(data.finance.revenue)}, expenses ${kes(data.finance.expenses)}, net ${kes(data.finance.netProfit)}. Cash ${kes(data.finance.cash)}, overdue receivables ${kes(data.finance.receivables.overdueTotal)}.`);
  }
  if (data.projects) lines.push(`${data.projects.active} active projects, ${data.projects.overdueTasks} overdue tasks.`);
  if (data.attention.approvals !== null) lines.push(`${data.attention.approvals} approvals waiting.`);
  return lines.join(" ") || "Nothing in this report falls within your role.";
}

/** An extra on top of the figures. The report still goes out without it, and its run records why it is missing. */
async function briefing(db: PrismaClient, user: AuthUser): Promise<{ text: string | null; note: string | null }> {
  if (!openAiConfigured()) return { text: null, note: "OPENAI_API_KEY is not set, so there is no commentary" };
  if (!hasPermission(user, "agents.use")) return { text: null, note: "This person cannot use agents" };
  try {
    const run = await runAgent(db, user, { agentKey: "executive", source: "WORKFLOW", maxLevel: 1, message: "Write a three-sentence commentary on this week: what changed, what is at risk, and what needs a decision." });
    return { text: run.output, note: null };
  } catch (error) {
    return { text: null, note: error instanceof AppError ? error.message : "The commentary failed" };
  }
}

const isoWeek = (now: Date) => {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  day.setUTCDate(day.getUTCDate() + 4 - (day.getUTCDay() || 7));
  const yearStart = Date.UTC(day.getUTCFullYear(), 0, 1);
  return `${day.getUTCFullYear()}-W${String(Math.ceil(((day.getTime() - yearStart) / DAY + 1) / 7)).padStart(2, "0")}`;
};

/** Finds what is due and records a run for each. Keys carry the date or week, so running it twice changes nothing. */
export async function runDailyScan(db: PrismaClient, now = new Date()) {
  const week = isoWeek(now);
  const soon = new Date(now.getTime() + 3 * DAY);
  const before = await db.workflowRun.count();
  const [invoices, projects, milestones, starting, ended, partners] = await Promise.all([
    db.invoice.findMany({ where: { status: { in: ["ISSUED", "PARTIALLY_PAID"] }, dueAt: { lt: now } }, select: { id: true } }),
    db.project.findMany({ where: { status: { in: ["PLANNING", "ACTIVE", "ON_HOLD"] }, dueDate: { gte: now, lte: soon } }, select: { id: true, dueDate: true } }),
    db.milestone.findMany({ where: { completedAt: null, dueDate: { gte: now, lte: soon } }, select: { id: true, dueDate: true } }),
    db.campaign.findMany({ where: { status: "PLANNED", startDate: { gte: now, lte: soon } }, select: { id: true } }),
    db.campaign.findMany({ where: { endDate: { gte: new Date(now.getTime() - DAY), lt: now } }, select: { id: true } }),
    db.partner.findMany({ where: { archivedAt: null, nextFollowUpAt: { lte: now } }, select: { id: true } }),
  ]);
  for (const { id } of invoices) await emitWorkflow(db, { type: "overdue_invoice", key: `overdue_invoice:${id}:${week}`, payload: { invoiceId: id } });
  for (const { id, dueDate } of projects) await emitWorkflow(db, { type: "project_deadline", key: `project_deadline:${id}:${date(dueDate!)}`, payload: { kind: "project", id } });
  for (const { id, dueDate } of milestones) await emitWorkflow(db, { type: "project_deadline", key: `project_deadline:${id}:${date(dueDate!)}`, payload: { kind: "milestone", id } });
  for (const { id } of starting) await emitWorkflow(db, { type: "marketing_campaign", key: `marketing_campaign:${id}:starting`, payload: { campaignId: id, moment: "starting" } });
  for (const { id } of ended) await emitWorkflow(db, { type: "marketing_campaign", key: `marketing_campaign:${id}:ended`, payload: { campaignId: id, moment: "ended" } });
  for (const { id } of partners) await emitWorkflow(db, { type: "partnership_follow_up", key: `partnership_follow_up:${id}:${week}`, payload: { partnerId: id } });
  return { created: await db.workflowRun.count() - before };
}

export async function emitWeeklyReports(db: PrismaClient, now = new Date()) {
  const recipients = await usersWithPermission(db, "dashboard.read");
  for (const userId of recipients) await emitWorkflow(db, { type: "weekly_report", key: `weekly_report:${isoWeek(now)}:${userId}`, payload: { userId } });
  return { recipients: recipients.length };
}

/** Prisma's messages can quote query values, so only its error code is kept. */
function storableError(error: unknown) {
  if (error instanceof Prisma.PrismaClientKnownRequestError) return `Database error ${error.code}`;
  if (error instanceof Prisma.PrismaClientUnknownRequestError || error instanceof Prisma.PrismaClientValidationError) return "Database error";
  return (error instanceof Error ? error.message : "Unknown error").slice(0, 500);
}

function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout;
  const timeout = new Promise<never>((_resolve, reject) => { timer = setTimeout(() => reject(new Error(`Timed out after ${Math.round(ms / 1000)} seconds`)), ms); });
  return Promise.race([work, timeout]).finally(() => clearTimeout(timer));
}

export type RunOutcome = { status: "SUCCEEDED" | "RETRYING" | "DEAD" | "SKIPPED"; error?: string };

/** Runs one workflow. The first line claims it, so a duplicate delivery does nothing. */
export async function executeRun(db: PrismaClient, id: string, options: { handlers?: Record<string, WorkflowHandler>; now?: Date; timeoutMs?: number } = {}): Promise<RunOutcome> {
  const claimed = await db.workflowRun.updateMany({ where: { id, status: { in: ["QUEUED", "DISPATCHED", "RETRYING"] } }, data: { status: "RUNNING", attempts: { increment: 1 }, startedAt: new Date() } });
  if (claimed.count !== 1) return { status: "SKIPPED" };
  const run = await db.workflowRun.findUniqueOrThrow({ where: { id } });
  const now = options.now ?? new Date();
  const handler = (options.handlers ?? WORKFLOW_HANDLERS)[run.type];
  const timeout = options.timeoutMs ?? handler?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  try {
    if (!handler) throw new Error(`No handler for workflow ${run.type}`);
    await withTimeout((async () => {
      const prepared = handler.prepare ? await handler.prepare(db, run.payload as never, now) : undefined;
      await db.$transaction(async (tx) => {
        const output = await handler.run(tx, run.payload as never, prepared, now);
        await tx.workflowRun.update({ where: { id }, data: { status: "SUCCEEDED", output: output ?? Prisma.JsonNull, lastError: null, finishedAt: new Date() } });
        await audit(tx, { actorId: null, action: "workflow.succeeded", entity: "WorkflowRun", entityId: id, meta: { type: run.type, attempts: run.attempts } });
      }, { timeout });
    })(), timeout);
    return { status: "SUCCEEDED" };
  } catch (error) {
    return recordFailure(db, run, storableError(error));
  }
}

async function recordFailure(db: PrismaClient, run: WorkflowRun, message: string): Promise<RunOutcome> {
  if (run.attempts < run.maxAttempts) {
    await db.workflowRun.update({ where: { id: run.id }, data: { status: "RETRYING", lastError: message } });
    return { status: "RETRYING", error: message };
  }
  await db.$transaction(async (tx) => {
    await tx.workflowRun.update({ where: { id: run.id }, data: { status: "DEAD", lastError: message, finishedAt: new Date() } });
    await audit(tx, { actorId: null, action: "workflow.dead", entity: "WorkflowRun", entityId: run.id, meta: { type: run.type, attempts: run.attempts, error: message } });
    await notifyAll(tx, await usersWithPermission(tx, "workflows.manage"), { title: "Workflow failed", body: `${WORKFLOW_HANDLERS[run.type]?.label ?? run.type} failed after ${run.attempts} attempts: ${message}`, href: "/admin/workflows?status=DEAD" });
  });
  return { status: "DEAD", error: message };
}

export type Enqueue = (run: { id: string; jobId: string; attempts: number }) => Promise<void>;

const STUCK_RUNNING_MS = 15 * 60000;
const STUCK_DISPATCHED_MS = 60 * 60000;

/**
 * Passes waiting runs to the queue, oldest first. Called on a timer by the worker. If the queue is down this raises and the
 * runs stay waiting. Also recovers runs whose worker died, or whose job vanished because Redis lost its data.
 */
export async function dispatchQueued(db: PrismaClient, enqueue: Enqueue, now = new Date()) {
  const stuck = await db.workflowRun.findMany({ where: { status: "RUNNING", startedAt: { lt: new Date(now.getTime() - STUCK_RUNNING_MS) } }, take: 50 });
  for (const run of stuck) {
    const message = "The worker stopped while running this";
    if (run.attempts >= run.maxAttempts) await recordFailure(db, run, message);
    else await db.workflowRun.updateMany({ where: { id: run.id, status: "RUNNING", startedAt: run.startedAt }, data: { status: "QUEUED", dispatchCount: { increment: 1 }, lastError: message } });
  }
  await db.workflowRun.updateMany({ where: { status: "DISPATCHED", startedAt: null, createdAt: { lt: new Date(now.getTime() - STUCK_DISPATCHED_MS) } }, data: { status: "QUEUED", dispatchCount: { increment: 1 } } });

  const runs = await db.workflowRun.findMany({ where: { status: "QUEUED" }, orderBy: { createdAt: "asc" }, take: 100 });
  for (const run of runs) {
    await enqueue({ id: run.id, jobId: `${run.id}-${run.dispatchCount}`, attempts: Math.max(1, run.maxAttempts - run.attempts) });
    await db.workflowRun.updateMany({ where: { id: run.id, status: "QUEUED" }, data: { status: "DISPATCHED" } });
  }
  return { dispatched: runs.length, recovered: stuck.length };
}

const HEARTBEAT_KEY = "workflow.workerHeartbeat";

export async function recordHeartbeat(db: PrismaClient, now = new Date()) {
  await db.companySetting.upsert({ where: { key: HEARTBEAT_KEY }, update: { value: now.toISOString() }, create: { key: HEARTBEAT_KEY, value: now.toISOString() } });
}

export async function workflowOverview(db: PrismaClient, now = new Date()) {
  const counts = await db.workflowRun.groupBy({ by: ["status"], _count: { _all: true } });
  const heartbeat = await db.companySetting.findUnique({ where: { key: HEARTBEAT_KEY } });
  const lastSeen = heartbeat ? new Date(heartbeat.value) : null;
  return {
    counts: Object.fromEntries(counts.map((row) => [row.status, row._count._all])) as Partial<Record<WorkflowRun["status"], number>>,
    worker: { lastSeen, running: Boolean(lastSeen && now.getTime() - lastSeen.getTime() < 60000) },
    redisConfigured: Boolean(process.env.REDIS_URL),
    types: Object.entries(WORKFLOW_HANDLERS).map(([key, handler]) => ({ key, label: handler.label })),
  };
}

export async function listWorkflowRuns(db: PrismaClient, input: { status?: WorkflowRun["status"]; type?: string } = {}) {
  const runs = await db.workflowRun.findMany({ where: { status: input.status, type: input.type }, orderBy: { createdAt: "desc" }, take: 100 });
  return runs.map(({ id, type, status, attempts, maxAttempts, lastError, output, createdAt, startedAt, finishedAt }) => ({ id, type, label: WORKFLOW_HANDLERS[type]?.label ?? type, status, attempts, maxAttempts, lastError, output, createdAt, startedAt, finishedAt }));
}

/** Manual retry of a dead run. It goes back through the queue like any other, with a fresh set of attempts. */
export async function retryWorkflowRun(db: PrismaClient, actor: AuthUser, id: string) {
  const run = await db.workflowRun.findUnique({ where: { id } });
  if (!run) throw notFound("Workflow run not found");
  await db.$transaction(async (tx) => {
    const claimed = await tx.workflowRun.updateMany({ where: { id, status: "DEAD" }, data: { status: "QUEUED", attempts: 0, dispatchCount: { increment: 1 }, startedAt: null, finishedAt: null } });
    if (claimed.count !== 1) throw conflict("Only a failed run can be retried");
    await audit(tx, { actorId: actor.id, action: "workflow.retry", entity: "WorkflowRun", entityId: id, meta: { type: run.type } });
  });
}
