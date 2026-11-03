import type { Prisma, PrismaClient, TaskPriority, TaskStatus } from "@prisma/client";
import { audit } from "./audit";
import { badRequest, conflict, forbidden, notFound } from "./errors";
import { dec } from "./ledger";
import { hasPermission, type AuthUser } from "./rbac";
import { endOfDay } from "./reports";

const person = { select: { id: true, email: true, name: true } } as const;

// ---- Projects --------------------------------------------------------------------------------------------------

export type ProjectInput = {
  name: string; organisationId: string; description?: string | null; startDate?: Date | null; dueDate?: Date | null;
  budget?: string | null; ownerId?: string | null; status?: "PLANNING" | "ACTIVE" | "ON_HOLD" | "COMPLETED" | "CANCELLED";
};

export async function listProjects(db: PrismaClient, input: { status?: ProjectInput["status"] } = {}) {
  const rows = await db.project.findMany({
    where: input.status ? { status: input.status } : {}, orderBy: { updatedAt: "desc" }, take: 200,
    include: { organisation: { select: { id: true, name: true } }, owner: person, tasks: { select: { status: true } } },
  });
  return rows.map(({ tasks, ...row }) => ({ ...row, taskCount: tasks.length, doneCount: tasks.filter((t) => t.status === "DONE").length }));
}

export async function getProject(db: PrismaClient, id: string) {
  const project = await db.project.findUnique({
    where: { id },
    include: {
      organisation: { select: { id: true, name: true } }, owner: person, opportunity: { select: { id: true, title: true } },
      milestones: { orderBy: [{ completedAt: "asc" }, { dueDate: "asc" }] },
    },
  });
  if (!project) throw notFound("Project not found");
  return project;
}

export async function createProject(db: PrismaClient, actor: AuthUser, input: ProjectInput) {
  if (!await db.organisation.findFirst({ where: { id: input.organisationId, archivedAt: null }, select: { id: true } })) throw badRequest("That organisation does not exist or is archived");
  return db.$transaction(async (tx) => {
    const created = await tx.project.create({ data: { ...input, ownerId: input.ownerId ?? actor.id } });
    await audit(tx, { actorId: actor.id, action: "project.create", entity: "Project", entityId: created.id });
    return created;
  });
}

export async function updateProject(db: PrismaClient, actor: AuthUser, id: string, input: Partial<Omit<ProjectInput, "organisationId">>) {
  return db.$transaction(async (tx) => {
    const updated = await tx.project.updateMany({ where: { id }, data: input });
    if (updated.count !== 1) throw notFound("Project not found");
    await audit(tx, { actorId: actor.id, action: "project.update", entity: "Project", entityId: id, meta: { fields: Object.keys(input) } });
    return tx.project.findUniqueOrThrow({ where: { id } });
  });
}

// ---- Milestones ------------------------------------------------------------------------------------------------

export async function createMilestone(db: PrismaClient, actor: AuthUser, projectId: string, input: { name: string; dueDate?: Date | null }) {
  if (!await db.project.findUnique({ where: { id: projectId }, select: { id: true } })) throw notFound("Project not found");
  return db.$transaction(async (tx) => {
    const created = await tx.milestone.create({ data: { ...input, projectId } });
    await audit(tx, { actorId: actor.id, action: "milestone.create", entity: "Milestone", entityId: created.id });
    return created;
  });
}

export async function setMilestoneCompleted(db: PrismaClient, actor: AuthUser, id: string, completed: boolean) {
  await db.$transaction(async (tx) => {
    const updated = await tx.milestone.updateMany({ where: { id }, data: { completedAt: completed ? new Date() : null } });
    if (updated.count !== 1) throw notFound("Milestone not found");
    await audit(tx, { actorId: actor.id, action: completed ? "milestone.complete" : "milestone.reopen", entity: "Milestone", entityId: id });
  });
}

// ---- Tasks -----------------------------------------------------------------------------------------------------

export type TaskInput = {
  title: string; description?: string | null; projectId?: string | null; milestoneId?: string | null; assigneeId?: string | null;
  priority?: TaskPriority; dueDate?: Date | null; status?: TaskStatus;
};

/** Tasks on a project need projects.read as well, so a task list can never reveal a project someone cannot open. */
function taskScope(user: AuthUser): Prisma.TaskWhereInput {
  return hasPermission(user, "projects.read") ? {} : { projectId: null };
}

async function assertTaskRefs(db: PrismaClient, user: AuthUser, input: Pick<TaskInput, "projectId" | "milestoneId" | "assigneeId">) {
  if (input.projectId) {
    if (!hasPermission(user, "projects.read")) throw forbidden("You cannot add tasks to projects");
    if (!await db.project.findUnique({ where: { id: input.projectId }, select: { id: true } })) throw badRequest("That project does not exist");
  }
  if (input.milestoneId) {
    const milestone = await db.milestone.findUnique({ where: { id: input.milestoneId }, select: { projectId: true } });
    if (!milestone || milestone.projectId !== input.projectId) throw badRequest("That milestone is not on this project");
  }
  if (input.assigneeId && !await db.user.findFirst({ where: { id: input.assigneeId, status: "ACTIVE" }, select: { id: true } })) throw badRequest("Assign the task to an active user");
}

export async function listTasks(db: PrismaClient, user: AuthUser, input: { projectId?: string; assigneeId?: string; openOnly?: boolean } = {}) {
  return db.task.findMany({
    where: {
      ...taskScope(user),
      ...(input.projectId ? { projectId: input.projectId } : {}),
      ...(input.assigneeId ? { assigneeId: input.assigneeId } : {}),
      ...(input.openOnly ? { status: { not: "DONE" } } : {}),
    },
    orderBy: [{ dueDate: { sort: "asc", nulls: "last" } }, { createdAt: "desc" }], take: 500,
    include: { assignee: person, project: { select: { id: true, name: true } }, milestone: { select: { id: true, name: true } } },
  });
}

export async function createTask(db: PrismaClient, actor: AuthUser, input: TaskInput) {
  await assertTaskRefs(db, actor, input);
  return db.$transaction(async (tx) => {
    const created = await tx.task.create({ data: { ...input, createdById: actor.id, completedAt: input.status === "DONE" ? new Date() : null } });
    await audit(tx, { actorId: actor.id, action: "task.create", entity: "Task", entityId: created.id });
    return created;
  });
}

async function visibleTask(db: PrismaClient, user: AuthUser, id: string) {
  const task = await db.task.findFirst({ where: { id, ...taskScope(user) } });
  if (!task) throw notFound("Task not found");
  return task;
}

export async function updateTask(db: PrismaClient, actor: AuthUser, id: string, input: Partial<TaskInput>) {
  const task = await visibleTask(db, actor, id);
  await assertTaskRefs(db, actor, { projectId: input.projectId === undefined ? task.projectId : input.projectId, milestoneId: input.milestoneId === undefined ? task.milestoneId : input.milestoneId, assigneeId: input.assigneeId });
  return db.$transaction(async (tx) => {
    const updated = await tx.task.update({
      where: { id },
      data: { ...input, ...(input.status ? { completedAt: input.status === "DONE" ? task.completedAt ?? new Date() : null } : {}) },
    });
    await audit(tx, { actorId: actor.id, action: "task.update", entity: "Task", entityId: id, meta: { fields: Object.keys(input) } });
    return updated;
  });
}

export async function deleteTask(db: PrismaClient, actor: AuthUser, id: string) {
  await visibleTask(db, actor, id);
  if (await db.timeEntry.count({ where: { taskId: id } }) > 0) throw conflict("This task has time logged against it. Mark it done instead");
  await db.$transaction(async (tx) => {
    await tx.task.delete({ where: { id } });
    await audit(tx, { actorId: actor.id, action: "task.delete", entity: "Task", entityId: id });
  });
}

// ---- Time tracking ---------------------------------------------------------------------------------------------

export async function listTimeEntries(db: PrismaClient, input: { projectId: string }) {
  return db.timeEntry.findMany({
    where: { projectId: input.projectId }, orderBy: { date: "desc" }, take: 200,
    include: { user: person, task: { select: { id: true, title: true } } },
  });
}

/** People log their own time. Hours are stored as Decimal so they add up exactly. */
export async function logTime(db: PrismaClient, actor: AuthUser, input: { projectId: string; taskId?: string | null; date: Date; hours: string; description?: string | null }) {
  const hours = dec(input.hours);
  if (hours.lte(0) || hours.gt(24)) throw badRequest("Hours must be above 0 and at most 24");
  if (!await db.project.findUnique({ where: { id: input.projectId }, select: { id: true } })) throw badRequest("That project does not exist");
  if (input.taskId) {
    const task = await db.task.findUnique({ where: { id: input.taskId }, select: { projectId: true } });
    if (!task || task.projectId !== input.projectId) throw badRequest("That task is not on this project");
  }
  const start = new Date(Date.UTC(input.date.getUTCFullYear(), input.date.getUTCMonth(), input.date.getUTCDate()));
  const logged = await db.timeEntry.aggregate({ where: { userId: actor.id, date: { gte: start, lte: endOfDay(start) } }, _sum: { hours: true } });
  if (dec(logged._sum.hours ?? 0).plus(hours).gt(24)) throw conflict("That would be more than 24 hours on one day");
  return db.$transaction(async (tx) => {
    const created = await tx.timeEntry.create({ data: { ...input, date: start, hours: hours.toFixed(2), userId: actor.id } });
    await audit(tx, { actorId: actor.id, action: "time.log", entity: "TimeEntry", entityId: created.id, meta: { hours: hours.toFixed(2) } });
    return created;
  });
}

export async function deleteTimeEntry(db: PrismaClient, actor: AuthUser, id: string) {
  const entry = await db.timeEntry.findUnique({ where: { id } });
  if (!entry) throw notFound("Time entry not found");
  if (entry.userId !== actor.id && !hasPermission(actor, "projects.write")) throw forbidden("You can only delete your own time");
  await db.$transaction(async (tx) => {
    await tx.timeEntry.delete({ where: { id } });
    await audit(tx, { actorId: actor.id, action: "time.delete", entity: "TimeEntry", entityId: id, meta: { ownerId: entry.userId } });
  });
}

// ---- Cost rates and profitability ------------------------------------------------------------------------------

export async function listCostRates(db: PrismaClient) {
  return db.costRate.findMany({ orderBy: [{ user: { email: "asc" } }, { effectiveFrom: "desc" }], include: { user: person } });
}

/** Not exposed to project roles: an hourly cost is close to a salary, so it needs finance.write. */
export async function setCostRate(db: PrismaClient, actor: AuthUser, input: { userId: string; effectiveFrom: Date; hourlyRate: string }) {
  if (!await db.user.findUnique({ where: { id: input.userId }, select: { id: true } })) throw badRequest("That user does not exist");
  return db.$transaction(async (tx) => {
    const saved = await tx.costRate.upsert({
      where: { userId_effectiveFrom: { userId: input.userId, effectiveFrom: input.effectiveFrom } },
      update: { hourlyRate: input.hourlyRate }, create: input,
    });
    // No amount here: the audit log can be read by people who should not see pay.
    await audit(tx, { actorId: actor.id, action: "cost_rate.set", entity: "User", entityId: input.userId });
    return saved;
  });
}

/**
 * Revenue and expenses come from posted journals, in KES, and a reversal removes them. Labour is a management estimate
 * (hours x cost rate), so it is reported apart from the ledger, and hours with no rate are counted rather than hidden.
 */
export async function projectProfitability(db: PrismaClient, projectId: string) {
  const project = await db.project.findUnique({ where: { id: projectId }, select: { id: true, budget: true } });
  if (!project) throw notFound("Project not found");
  const [invoices, expenses, entries, rates] = await Promise.all([
    db.invoice.findMany({ where: { projectId, journalEntryId: { not: null } }, select: { journalEntryId: true } }),
    db.expense.findMany({ where: { projectId }, select: { journalEntryId: true, accountId: true } }),
    db.timeEntry.findMany({ where: { projectId }, select: { userId: true, date: true, hours: true } }),
    db.costRate.findMany({ orderBy: { effectiveFrom: "desc" }, select: { userId: true, effectiveFrom: true, hourlyRate: true } }),
  ]);
  const notReversed = { status: "POSTED" as const, reversedBy: null };
  const [revenueLines, expenseLines] = await Promise.all([
    db.journalLine.findMany({ where: { entryId: { in: invoices.map((i) => i.journalEntryId!) }, entry: notReversed, account: { systemKey: "REVENUE" } }, select: { debit: true, credit: true } }),
    db.journalLine.findMany({ where: { entryId: { in: expenses.map((e) => e.journalEntryId) }, entry: notReversed }, select: { entryId: true, accountId: true, debit: true } }),
  ]);
  const revenue = revenueLines.reduce((sum, line) => sum.plus(line.credit.toString()).minus(line.debit.toString()), dec(0));
  // Only the line on the expense's own account: VAT and the credit side are not project cost.
  const accountOf = new Map(expenses.map((e) => [e.journalEntryId, e.accountId]));
  const directCosts = expenseLines.filter((line) => accountOf.get(line.entryId) === line.accountId).reduce((sum, line) => sum.plus(line.debit.toString()), dec(0));

  let hours = dec(0);
  let unpricedHours = dec(0);
  let labour = dec(0);
  for (const entry of entries) {
    hours = hours.plus(entry.hours.toString());
    const rate = rates.find((r) => r.userId === entry.userId && r.effectiveFrom <= entry.date);
    if (rate) labour = labour.plus(dec(entry.hours).mul(rate.hourlyRate.toString()));
    else unpricedHours = unpricedHours.plus(entry.hours.toString());
  }
  const roundedLabour = labour.toDecimalPlaces(2, 4);
  const profit = revenue.minus(directCosts).minus(roundedLabour);
  return {
    revenue: revenue.toFixed(2), directCosts: directCosts.toFixed(2), labourCost: roundedLabour.toFixed(2), profit: profit.toFixed(2),
    marginPercent: revenue.gt(0) ? profit.div(revenue).mul(100).toDecimalPlaces(1, 4).toNumber() : null,
    hours: hours.toFixed(2), unpricedHours: unpricedHours.toFixed(2),
    budget: project.budget?.toFixed(2) ?? null,
    budgetRemaining: project.budget ? dec(project.budget).minus(directCosts).minus(roundedLabour).toFixed(2) : null,
  };
}

// ---- Calendar --------------------------------------------------------------------------------------------------

export type CalendarItem = { key: string; kind: "Task" | "Milestone" | "Follow-up" | "Event" | "Content" | "Partner follow-up"; title: string; date: Date; endsAt?: Date; href?: string; done?: boolean };

/** One view over everything with a date, limited to what the person's permissions allow. */
export async function calendarItems(db: PrismaClient, user: AuthUser, input: { from: Date; to: Date }) {
  const range = { gte: input.from, lte: input.to };
  const can = (permission: string) => hasPermission(user, permission);
  const [tasks, milestones, activities, events, content, partners] = await Promise.all([
    db.task.findMany({ where: { ...taskScope(user), dueDate: range }, take: 500, select: { id: true, title: true, dueDate: true, status: true, projectId: true } }),
    can("projects.read") ? db.milestone.findMany({ where: { dueDate: range }, take: 200, select: { id: true, name: true, dueDate: true, completedAt: true, projectId: true } }) : [],
    can("crm.read") ? db.activity.findMany({ where: { dueAt: range }, take: 200, select: { id: true, subject: true, dueAt: true, completedAt: true } }) : [],
    db.calendarEvent.findMany({ where: { startsAt: range, OR: [{ shared: true }, { createdById: user.id }] }, take: 200 }),
    can("marketing.read") ? db.contentItem.findMany({ where: { publishDate: range }, take: 200, select: { id: true, title: true, publishDate: true, status: true } }) : [],
    can("partnerships.read") ? db.partner.findMany({ where: { nextFollowUpAt: range, archivedAt: null }, take: 200, select: { id: true, name: true, nextFollowUpAt: true } }) : [],
  ]);
  const items: CalendarItem[] = [
    ...tasks.map((t) => ({ key: `task-${t.id}`, kind: "Task" as const, title: t.title, date: t.dueDate!, href: t.projectId ? `/projects/${t.projectId}` : "/tasks", done: t.status === "DONE" })),
    ...milestones.map((m) => ({ key: `milestone-${m.id}`, kind: "Milestone" as const, title: m.name, date: m.dueDate!, href: `/projects/${m.projectId}`, done: !!m.completedAt })),
    ...activities.map((a) => ({ key: `activity-${a.id}`, kind: "Follow-up" as const, title: a.subject, date: a.dueAt!, href: "/crm/activities?open=1", done: !!a.completedAt })),
    ...events.map((e) => ({ key: `event-${e.id}`, kind: "Event" as const, title: e.title, date: e.startsAt, endsAt: e.endsAt })),
    ...content.map((c) => ({ key: `content-${c.id}`, kind: "Content" as const, title: c.title, date: c.publishDate!, href: "/marketing/content", done: c.status === "PUBLISHED" })),
    ...partners.map((p) => ({ key: `partner-${p.id}`, kind: "Partner follow-up" as const, title: p.name, date: p.nextFollowUpAt!, href: `/partnerships/${p.id}` })),
  ];
  return items.sort((a, b) => a.date.getTime() - b.date.getTime());
}

export async function createCalendarEvent(db: PrismaClient, actor: AuthUser, input: { title: string; startsAt: Date; endsAt: Date; location?: string | null; notes?: string | null; shared?: boolean }) {
  if (input.endsAt < input.startsAt) throw badRequest("An event must end after it starts");
  return db.$transaction(async (tx) => {
    const created = await tx.calendarEvent.create({ data: { ...input, createdById: actor.id } });
    await audit(tx, { actorId: actor.id, action: "event.create", entity: "CalendarEvent", entityId: created.id });
    return created;
  });
}

export async function deleteCalendarEvent(db: PrismaClient, actor: AuthUser, id: string) {
  await db.$transaction(async (tx) => {
    const deleted = await tx.calendarEvent.deleteMany({ where: { id, createdById: actor.id } });
    if (deleted.count !== 1) throw notFound("Event not found");
    await audit(tx, { actorId: actor.id, action: "event.delete", entity: "CalendarEvent", entityId: id });
  });
}

export function activeUserOptions(db: PrismaClient) {
  return db.user.findMany({ where: { status: "ACTIVE" }, orderBy: { email: "asc" }, select: { id: true, email: true, name: true } });
}
