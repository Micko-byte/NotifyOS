import type { PrismaClient } from "@prisma/client";
import { dec } from "./ledger";
import { hasPermission, type AuthUser } from "./rbac";
import { endOfDay, profitAndLoss } from "./reports";
import { salesForecast } from "./sales";

/**
 * Every financial figure here is calculated live from posted journals, in KES, through the same rules as the reports.
 * Sales figures come from deals, which are not in the ledger, and are labelled so on the screen. Each section is included
 * only if the person's role can read that module, so a section someone cannot see is never sent to their browser.
 */

export type PeriodKey = "month" | "quarter" | "year" | "last12";

export function periodRange(key: PeriodKey, now = new Date()) {
  const y = now.getUTCFullYear();
  const m = now.getUTCMonth();
  const to = endOfDay(now);
  const span = (startMonth: number, months: number) => ({
    from: new Date(Date.UTC(y, startMonth, 1)),
    previousFrom: new Date(Date.UTC(y, startMonth - months, 1)),
    previousTo: new Date(Date.UTC(y, startMonth, 1) - 1),
  });
  if (key === "month") return { to, ...span(m, 1) };
  if (key === "quarter") return { to, ...span(Math.floor(m / 3) * 3, 3) };
  if (key === "year") return { to, ...span(0, 12) };
  return { to, ...span(m - 11, 12) };
}

export type MonthPoint = { month: string; revenue: string; expenses: string; net: string; closingCash: string };

/** One row per month for the last 12, including empty months, so a chart never skips time. */
async function monthlySeries(db: PrismaClient, now: Date): Promise<MonthPoint[]> {
  const firstMonth = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1));
  // Amounts come back as text, so they stay exact decimals.
  const rows = await db.$queryRaw<{ month: Date; type: string; isCash: boolean; debit: string; credit: string }[]>`
    SELECT date_trunc('month', e."date") AS month, a."type"::text AS type, a."isCash" AS "isCash",
      SUM(l."debit")::text AS debit, SUM(l."credit")::text AS credit
    FROM "JournalLine" l
    JOIN "JournalEntry" e ON e."id" = l."entryId"
    JOIN "Account" a ON a."id" = l."accountId"
    WHERE e."status" = 'POSTED' AND e."date" <= ${endOfDay(now)}
    GROUP BY 1, 2, 3`;
  const key = (date: Date) => date.toISOString().slice(0, 7);
  const before = rows.filter((row) => row.isCash && row.month < firstMonth);
  let cash = before.reduce((sum, row) => sum.plus(row.debit).minus(row.credit), dec(0));
  return Array.from({ length: 12 }, (_, index) => {
    const month = key(new Date(Date.UTC(firstMonth.getUTCFullYear(), firstMonth.getUTCMonth() + index, 1)));
    const here = rows.filter((row) => key(row.month) === month);
    const revenue = here.filter((row) => row.type === "REVENUE").reduce((sum, row) => sum.plus(row.credit).minus(row.debit), dec(0));
    const expenses = here.filter((row) => row.type === "EXPENSE").reduce((sum, row) => sum.plus(row.debit).minus(row.credit), dec(0));
    cash = here.filter((row) => row.isCash).reduce((sum, row) => sum.plus(row.debit).minus(row.credit), cash);
    return { month, revenue: revenue.toFixed(2), expenses: expenses.toFixed(2), net: revenue.minus(expenses).toFixed(2), closingCash: cash.toFixed(2) };
  });
}

const AGE_BUCKETS = ["Not yet due", "1-30 days", "31-60 days", "61-90 days", "Over 90 days"] as const;

function ageBucket(days: number) {
  if (days <= 0) return 0;
  if (days <= 30) return 1;
  if (days <= 60) return 2;
  if (days <= 90) return 3;
  return 4;
}

/**
 * The receivable from its journal lines, traced back to each invoice. Totals therefore equal the ledger's receivable
 * balance: anything not traceable to an invoice, such as a manual journal, is shown as unallocated rather than dropped.
 */
async function receivablesAgeing(db: PrismaClient, now: Date) {
  const lines = await db.journalLine.findMany({
    where: { account: { systemKey: "AR" }, entry: { status: "POSTED", date: { lte: endOfDay(now) } } },
    select: { debit: true, credit: true, entry: { select: { sourceType: true, sourceId: true } } },
  });
  const paymentIds = [...new Set(lines.filter((line) => line.entry.sourceType === "PAYMENT" && line.entry.sourceId).map((line) => line.entry.sourceId!))];
  const payments = await db.payment.findMany({ where: { id: { in: paymentIds } }, select: { id: true, invoiceId: true } });
  const invoiceOfPayment = new Map(payments.map((payment) => [payment.id, payment.invoiceId]));

  const byInvoice = new Map<string, ReturnType<typeof dec>>();
  let unallocated = dec(0);
  for (const line of lines) {
    const net = dec(line.debit).minus(line.credit.toString());
    const invoiceId = line.entry.sourceType === "INVOICE" ? line.entry.sourceId : line.entry.sourceType === "PAYMENT" ? invoiceOfPayment.get(line.entry.sourceId ?? "") : null;
    if (invoiceId) byInvoice.set(invoiceId, (byInvoice.get(invoiceId) ?? dec(0)).plus(net));
    else unallocated = unallocated.plus(net);
  }
  const open = [...byInvoice.entries()].filter(([, balance]) => !balance.isZero());
  const invoices = await db.invoice.findMany({
    where: { id: { in: open.map(([id]) => id) } },
    select: { id: true, number: true, dueAt: true, organisation: { select: { name: true } } },
  });
  const infoOf = new Map(invoices.map((invoice) => [invoice.id, invoice]));
  const totals = AGE_BUCKETS.map((label) => ({ label, amount: dec(0), count: 0 }));
  const overdue: { id: string; number: string; client: string; amount: string; daysOverdue: number; sortAmount: ReturnType<typeof dec> }[] = [];
  for (const [id, balance] of open) {
    const invoice = infoOf.get(id);
    const days = invoice?.dueAt ? Math.floor((now.getTime() - invoice.dueAt.getTime()) / 86400000) : 0;
    const bucket = totals[ageBucket(days)];
    bucket.amount = bucket.amount.plus(balance);
    bucket.count += 1;
    if (days > 0 && invoice) overdue.push({ id, number: invoice.number, client: invoice.organisation.name, amount: balance.toFixed(2), daysOverdue: days, sortAmount: balance });
  }
  const allocated = totals.reduce((sum, bucket) => sum.plus(bucket.amount), dec(0));
  return {
    buckets: totals.map((bucket) => ({ label: bucket.label, amount: bucket.amount.toFixed(2), count: bucket.count })),
    total: allocated.plus(unallocated).toFixed(2),
    overdueTotal: totals.slice(1).reduce((sum, bucket) => sum.plus(bucket.amount), dec(0)).toFixed(2),
    unallocated: unallocated.toFixed(2),
    largestOverdue: overdue.sort((a, b) => b.sortAmount.comparedTo(a.sortAmount)).slice(0, 5).map(({ sortAmount: _sortAmount, ...row }) => row),
  };
}

async function balanceOf(db: PrismaClient, where: Parameters<PrismaClient["journalLine"]["aggregate"]>[0]["where"], now: Date) {
  const sum = await db.journalLine.aggregate({ where: { ...where, entry: { status: "POSTED", date: { lte: endOfDay(now) } } }, _sum: { debit: true, credit: true } });
  return dec(sum._sum.debit ?? 0).minus(sum._sum.credit?.toString() ?? 0);
}

async function financeSection(db: PrismaClient, key: PeriodKey, now: Date) {
  const range = periodRange(key, now);
  const [current, previous, cash, payable, months, ageing, draftJournals, firstPosted] = await Promise.all([
    profitAndLoss(db, { from: range.from, to: range.to }),
    profitAndLoss(db, { from: range.previousFrom, to: range.previousTo }),
    balanceOf(db, { account: { isCash: true } }, now),
    balanceOf(db, { account: { systemKey: "AP" } }, now),
    monthlySeries(db, now),
    receivablesAgeing(db, now),
    db.journalEntry.count({ where: { status: "DRAFT" } }),
    db.journalEntry.findFirst({ where: { status: "POSTED" }, select: { id: true } }),
  ]);
  return {
    hasPostedJournals: !!firstPosted,
    period: { from: range.from, to: range.to },
    revenue: current.revenue.total, expenses: current.expenses.total, netProfit: current.netProfit,
    previous: { revenue: previous.revenue.total, expenses: previous.expenses.total, netProfit: previous.netProfit },
    cash: cash.toFixed(2),
    // Stored as a credit balance, shown as the positive amount owed.
    payables: payable.negated().toFixed(2),
    receivables: ageing,
    months,
    draftJournals,
  };
}

async function salesSection(db: PrismaClient) {
  const forecast = await salesForecast(db);
  return { period: forecast.period, rows: forecast.rows.map(({ currency, pipeline, weighted, won, target, attainmentPercent }) => ({ currency, pipeline, weighted, won, target, attainmentPercent })) };
}

async function projectsSection(db: PrismaClient, now: Date) {
  const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const [active, overdueTasks, overdueMilestones, unassigned] = await Promise.all([
    db.project.count({ where: { status: { in: ["PLANNING", "ACTIVE"] } } }),
    db.task.count({ where: { projectId: { not: null }, status: { not: "DONE" }, dueDate: { lt: startOfToday } } }),
    db.milestone.count({ where: { completedAt: null, dueDate: { lt: startOfToday } } }),
    db.task.count({ where: { projectId: { not: null }, status: { not: "DONE" }, assigneeId: null } }),
  ]);
  return { active, overdueTasks, overdueMilestones, unassigned };
}

export async function executiveDashboard(db: PrismaClient, user: AuthUser, input: { period?: PeriodKey; now?: Date } = {}) {
  const now = input.now ?? new Date();
  const key = input.period ?? "year";
  const can = (permission: string) => hasPermission(user, permission);
  const startOfToday = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  const [finance, sales, projects, approvals, invoicesAwaiting, myTasks, campaigns, partnerFollowUps, pendingLeave] = await Promise.all([
    can("finance.read") ? financeSection(db, key, now) : null,
    can("sales.read") ? salesSection(db) : null,
    can("projects.read") ? projectsSection(db, now) : null,
    can("approvals.decide") ? db.approvalRequest.count({ where: { status: "PENDING" } }) : null,
    can("finance.read") ? db.invoice.count({ where: { status: "PENDING_APPROVAL" } }) : null,
    can("tasks.read") ? db.task.count({ where: { assigneeId: user.id, status: { not: "DONE" }, ...(can("projects.read") ? {} : { projectId: null }) } }) : null,
    can("marketing.read") ? db.campaign.count({ where: { status: "ACTIVE" } }) : null,
    can("partnerships.read") ? db.partner.count({ where: { archivedAt: null, nextFollowUpAt: { lt: startOfToday } } }) : null,
    can("hr.read") ? db.leaveRequest.count({ where: { status: "PENDING" } }) : null,
  ]);
  return { period: key, finance, sales, projects, attention: { approvals, invoicesAwaiting, myTasks, campaigns, partnerFollowUps, pendingLeave } };
}
