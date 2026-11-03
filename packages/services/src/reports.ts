import type { PrismaClient } from "@prisma/client";
import { trialBalance as computeTrialBalance } from "./accounting";
import { notFound } from "./errors";
import { dec } from "./ledger";

/**
 * Every figure here comes from posted journals only, in the base currency (KES). Dates are inclusive, and `to` runs to the
 * end of its day. Nothing is cached, stored or estimated.
 */

export type ReportRow = { accountId: string; code: string; name: string; amount: string };

export function endOfDay(date: Date) {
  return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate(), 23, 59, 59, 999));
}

async function accountTotals(db: PrismaClient, range: { from?: Date; to?: Date }) {
  const [groups, accounts] = await Promise.all([
    db.journalLine.groupBy({
      by: ["accountId"],
      where: { entry: { status: "POSTED", date: { gte: range.from, lte: range.to ? endOfDay(range.to) : undefined } } },
      _sum: { debit: true, credit: true },
    }),
    db.account.findMany({ orderBy: { code: "asc" } }),
  ]);
  const byId = new Map(groups.map((group) => [group.accountId, group._sum]));
  return accounts.flatMap((account) => {
    const sums = byId.get(account.id);
    if (!sums) return [];
    return [{ account, debit: dec(sums.debit ?? 0), credit: dec(sums.credit ?? 0) }];
  });
}

export async function trialBalanceReport(db: PrismaClient, input: { to: Date }) {
  const totals = await accountTotals(db, { to: input.to });
  const { balanced } = computeTrialBalance([totals.map((row) => ({ accountId: row.account.id, debit: row.debit.toString(), credit: row.credit.toString() }))]);
  const rows = totals
    .map((row) => {
      const net = row.debit.minus(row.credit);
      return { accountId: row.account.id, code: row.account.code, name: row.account.name, type: row.account.type, debit: net.gt(0) ? net.toFixed(2) : "0.00", credit: net.lt(0) ? net.abs().toFixed(2) : "0.00" };
    })
    .filter((row) => row.debit !== "0.00" || row.credit !== "0.00");
  return {
    to: input.to, rows, balanced,
    totalDebit: rows.reduce((sum, row) => sum.plus(row.debit), dec(0)).toFixed(2),
    totalCredit: rows.reduce((sum, row) => sum.plus(row.credit), dec(0)).toFixed(2),
  };
}

function section(totals: Awaited<ReturnType<typeof accountTotals>>, type: string, creditNormal: boolean) {
  const rows: ReportRow[] = totals
    .filter((row) => row.account.type === type)
    .map((row) => ({
      accountId: row.account.id, code: row.account.code, name: row.account.name,
      amount: (creditNormal ? row.credit.minus(row.debit) : row.debit.minus(row.credit)).toFixed(2),
    }))
    .filter((row) => !dec(row.amount).isZero());
  return { rows, total: rows.reduce((sum, row) => sum.plus(row.amount), dec(0)) };
}

export async function profitAndLoss(db: PrismaClient, input: { from: Date; to: Date }) {
  const totals = await accountTotals(db, input);
  const revenue = section(totals, "REVENUE", true);
  const expenses = section(totals, "EXPENSE", false);
  return {
    from: input.from, to: input.to,
    revenue: { rows: revenue.rows, total: revenue.total.toFixed(2) },
    expenses: { rows: expenses.rows, total: expenses.total.toFixed(2) },
    netProfit: revenue.total.minus(expenses.total).toFixed(2),
  };
}

/** Earnings are not closed into equity each year: they are computed from all revenue and expenses up to the date. */
export async function balanceSheet(db: PrismaClient, input: { to: Date }) {
  const totals = await accountTotals(db, { to: input.to });
  const assets = section(totals, "ASSET", false);
  const liabilities = section(totals, "LIABILITY", true);
  const equity = section(totals, "EQUITY", true);
  const earnings = section(totals, "REVENUE", true).total.minus(section(totals, "EXPENSE", false).total);
  const totalEquity = equity.total.plus(earnings);
  const totalLiabilitiesAndEquity = liabilities.total.plus(totalEquity);
  return {
    to: input.to,
    assets: { rows: assets.rows, total: assets.total.toFixed(2) },
    liabilities: { rows: liabilities.rows, total: liabilities.total.toFixed(2) },
    equity: { rows: equity.rows, currentEarnings: earnings.toFixed(2), total: totalEquity.toFixed(2) },
    totalLiabilitiesAndEquity: totalLiabilitiesAndEquity.toFixed(2),
    balanced: assets.total.eq(totalLiabilitiesAndEquity),
  };
}

const CATEGORIES = ["OPERATING", "INVESTING", "FINANCING"] as const;

/** Direct method: each cash movement is classified by the other accounts on the same journal. */
export async function cashFlow(db: PrismaClient, input: { from: Date; to: Date }) {
  const before = new Date(input.from.getTime() - 1);
  const [cashAccounts, entries, openingGroups] = await Promise.all([
    db.account.findMany({ where: { isCash: true }, select: { id: true } }),
    db.journalEntry.findMany({
      where: { status: "POSTED", date: { gte: input.from, lte: endOfDay(input.to) }, lines: { some: { account: { isCash: true } } } },
      include: { lines: { include: { account: true } } },
    }),
    db.journalLine.aggregate({ where: { account: { isCash: true }, entry: { status: "POSTED", date: { lte: before } } }, _sum: { debit: true, credit: true } }),
  ]);
  void cashAccounts;
  const rows = new Map(CATEGORIES.map((category) => [category, new Map<string, { code: string; name: string; amount: ReturnType<typeof dec> }>()]));
  for (const entry of entries) {
    for (const line of entry.lines) {
      if (line.account.isCash) continue;
      const bucket = rows.get(line.account.cashFlowCategory)!;
      const existing = bucket.get(line.accountId) ?? { code: line.account.code, name: line.account.name, amount: dec(0) };
      // A credit on the other side means cash came in.
      existing.amount = existing.amount.plus(line.credit.toString()).minus(line.debit.toString());
      bucket.set(line.accountId, existing);
    }
  }
  const sections = CATEGORIES.map((category) => {
    const items = [...rows.get(category)!.entries()]
      .map(([accountId, row]) => ({ accountId, code: row.code, name: row.name, amount: row.amount.toFixed(2) }))
      .filter((row) => !dec(row.amount).isZero())
      .sort((a, b) => a.code.localeCompare(b.code));
    return { category, rows: items, total: items.reduce((sum, row) => sum.plus(row.amount), dec(0)).toFixed(2) };
  });
  const net = sections.reduce((sum, row) => sum.plus(row.total), dec(0));
  const opening = dec(openingGroups._sum.debit ?? 0).minus(openingGroups._sum.credit?.toString() ?? 0);
  return { from: input.from, to: input.to, sections, netChange: net.toFixed(2), opening: opening.toFixed(2), closing: opening.plus(net).toFixed(2) };
}

export async function budgetVsActual(db: PrismaClient, id: string) {
  const budget = await db.budget.findUnique({ where: { id }, include: { lines: { include: { account: true }, orderBy: { account: { code: "asc" } } } } });
  if (!budget) throw notFound("Budget not found");
  const totals = await accountTotals(db, { from: budget.periodStart, to: budget.periodEnd });
  const actualOf = new Map(totals.map((row) => [row.account.id, row]));
  const rows = budget.lines.map((line) => {
    const totalsForAccount = actualOf.get(line.accountId);
    const actual = !totalsForAccount ? dec(0)
      : line.account.type === "REVENUE" ? totalsForAccount.credit.minus(totalsForAccount.debit) : totalsForAccount.debit.minus(totalsForAccount.credit);
    const budgeted = dec(line.amount);
    // Positive variance is always good news: more revenue than planned, or less expense.
    const variance = line.account.type === "REVENUE" ? actual.minus(budgeted) : budgeted.minus(actual);
    return { accountId: line.accountId, code: line.account.code, name: line.account.name, type: line.account.type, budget: budgeted.toFixed(2), actual: actual.toFixed(2), variance: variance.toFixed(2) };
  });
  return { id: budget.id, name: budget.name, periodStart: budget.periodStart, periodEnd: budget.periodEnd, rows };
}
