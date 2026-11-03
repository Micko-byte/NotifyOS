import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import Decimal from "decimal.js";
import { PrismaClient } from "@prisma/client";
import { decideApproval, listApprovals } from "../../packages/services/src/approvals";
import { createOrganisation } from "../../packages/services/src/crm";
import { executiveDashboard, periodRange } from "../../packages/services/src/dashboard";
import { createExpense, createInvoice, recordPayment, reversePayment, setExchangeRate, submitInvoice, voidInvoice } from "../../packages/services/src/finance";
import { loadSessionUser } from "../../packages/services/src/identity";
import { createDraftJournal, postDraftJournal, reverseManualJournal } from "../../packages/services/src/ledger";
import { createTask } from "../../packages/services/src/projects";
import { balanceSheet, cashFlow, profitAndLoss, trialBalanceReport } from "../../packages/services/src/reports";
import { createOpportunity } from "../../packages/services/src/sales";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();
async function actorFor(email: string, roles: string[]) {
  const user = await makeUser(prisma, email, roles);
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}
type Actor = Awaited<ReturnType<typeof actorFor>>;
let clerk: Actor, approver: Actor;
const NOW = new Date();
const account = async (code: string) => (await prisma.account.findUniqueOrThrow({ where: { code } })).id;
const finance = async (period: "month" | "quarter" | "year" | "last12" = "year") => (await executiveDashboard(prisma, clerk, { period })).finance!;
const monthsAgo = (n: number, day = 10) => new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth() - n, day));

async function issued(amount: string, input: { currency?: string; dueAt?: Date; taxCode?: string } = {}) {
  const organisation = await prisma.organisation.findFirst() ?? await createOrganisation(prisma, clerk, { name: "Acme" });
  const invoice = await createInvoice(prisma, clerk, { organisationId: organisation.id, currency: input.currency, dueAt: input.dueAt, items: [{ description: "Work", quantity: "1", unitPrice: amount, taxCode: input.taxCode ?? "VAT16" }] });
  await submitInvoice(prisma, clerk, invoice.id);
  await decideApproval(prisma, approver, (await listApprovals(prisma, "PENDING"))[0].id, { approved: true });
  return prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
}

async function journal(date: Date, description: string, debitCode: string, creditCode: string, amount: string) {
  const draft = await createDraftJournal(prisma, clerk, { date, description, lines: [{ accountId: await account(debitCode), debit: amount, credit: "0" }, { accountId: await account(creditCode), debit: "0", credit: amount }] });
  return postDraftJournal(prisma, clerk, draft.id);
}

beforeAll(() => assertTestDatabase());
beforeEach(async () => {
  await resetDatabase(prisma);
  clerk = await actorFor("clerk@example.test", ["FINANCE"]);
  approver = await actorFor("approver@example.test", ["FINANCE"]);
});
afterAll(() => prisma.$disconnect());

describe("periods", () => {
  const at = new Date("2026-11-03T10:00:00Z");
  const iso = (d: Date) => d.toISOString().slice(0, 10);

  it("covers the expected dates, with the previous period just before", () => {
    expect(iso(periodRange("month", at).from)).toBe("2026-11-01");
    expect(iso(periodRange("month", at).previousFrom)).toBe("2026-10-01");
    expect(periodRange("month", at).previousTo.toISOString()).toBe("2026-10-31T23:59:59.999Z");
    expect(iso(periodRange("quarter", at).from)).toBe("2026-10-01");
    expect(iso(periodRange("quarter", at).previousFrom)).toBe("2026-07-01");
    expect(iso(periodRange("year", at).from)).toBe("2026-01-01");
    expect(iso(periodRange("year", at).previousFrom)).toBe("2025-01-01");
    expect(iso(periodRange("last12", at).from)).toBe("2025-12-01");
    expect(iso(periodRange("last12", at).previousFrom)).toBe("2024-12-01");
    expect(periodRange("year", at).to.toISOString()).toBe("2026-11-03T23:59:59.999Z");
  });

  it("crosses a year boundary in January", () => {
    expect(iso(periodRange("month", new Date("2027-01-15T00:00:00Z")).previousFrom)).toBe("2026-12-01");
    expect(iso(periodRange("quarter", new Date("2027-01-15T00:00:00Z")).previousFrom)).toBe("2026-10-01");
  });
});

describe("with nothing posted", () => {
  it("shows zeros and says so, inventing nothing", async () => {
    const data = await finance();
    expect(data.hasPostedJournals).toBe(false);
    expect(data).toMatchObject({ revenue: "0.00", expenses: "0.00", netProfit: "0.00", cash: "0.00", payables: "0.00" });
    expect(data.receivables.total).toBe("0.00");
    expect(data.months).toHaveLength(12);
    expect(data.months.every((m) => m.revenue === "0.00" && m.closingCash === "0.00")).toBe(true);
  });

  it("ignores documents and drafts that have not reached the ledger", async () => {
    const organisation = await createOrganisation(prisma, clerk, { name: "Acme" });
    await createInvoice(prisma, clerk, { organisationId: organisation.id, items: [{ description: "W", quantity: "1", unitPrice: "99999", taxCode: "VAT16" }] });
    const pending = await createInvoice(prisma, clerk, { organisationId: organisation.id, items: [{ description: "W", quantity: "1", unitPrice: "88888", taxCode: "VAT16" }] });
    await submitInvoice(prisma, clerk, pending.id);
    await createDraftJournal(prisma, clerk, { date: NOW, description: "Draft", lines: [{ accountId: await account("1010"), debit: "77777.00", credit: "0" }, { accountId: await account("4000"), debit: "0", credit: "77777.00" }] });
    await createOpportunity(prisma, clerk, { organisationId: organisation.id, title: "Deal", value: "66666.00" });
    const data = await finance();
    expect(data).toMatchObject({ hasPostedJournals: false, revenue: "0.00", cash: "0.00", draftJournals: 1 });
    expect(data.receivables.total).toBe("0.00");
  });
});

describe("every figure ties to the ledger", () => {
  async function scenario() {
    await setExchangeRate(prisma, clerk, { currency: "USD", effectiveDate: monthsAgo(14), rate: "129.71" });
    await journal(monthsAgo(13), "Before the chart window", "1010", "3000", "50000.00");
    await journal(monthsAgo(5), "Capital", "1010", "3000", "100000.00");
    await journal(monthsAgo(3), "Old sale", "1010", "4000", "20000.00");
    await journal(monthsAgo(2), "Old rent", "5200", "1010", "7000.33");
    const paid = await issued("1000.00");
    await recordPayment(prisma, clerk, { invoiceId: paid.id, amount: "1160.00", date: NOW, bankAccountId: await account("1010") });
    const part = await issued("33.33", { currency: "USD" });
    await recordPayment(prisma, clerk, { invoiceId: part.id, amount: "11.11", date: NOW, bankAccountId: await account("1010") });
    await issued("500.00");
    await createExpense(prisma, clerk, { accountId: await account("5400"), date: NOW, description: "Unpaid", amount: "250.50", taxCode: "VAT16" });
    await createExpense(prisma, clerk, { accountId: await account("5300"), date: NOW, description: "Paid", amount: "100.25", taxCode: "ZERO", paidFromAccountId: await account("1010") });
  }

  it("revenue, expenses and profit equal the profit and loss report for each period", async () => {
    await scenario();
    for (const period of ["month", "quarter", "year", "last12"] as const) {
      const range = periodRange(period);
      const report = await profitAndLoss(prisma, { from: range.from, to: range.to });
      const data = await finance(period);
      expect(data.revenue, period).toBe(report.revenue.total);
      expect(data.expenses, period).toBe(report.expenses.total);
      expect(data.netProfit, period).toBe(report.netProfit);
      const before = await profitAndLoss(prisma, { from: range.previousFrom, to: range.previousTo });
      expect(data.previous.netProfit, period).toBe(before.netProfit);
    }
  });

  it("cash, receivables and payables equal the trial balance", async () => {
    await scenario();
    const data = await finance();
    const tb = await trialBalanceReport(prisma, { to: NOW });
    const balance = (code: string) => { const row = tb.rows.find((r) => r.code === code); return row ? new Decimal(row.debit).minus(row.credit) : new Decimal(0); };
    expect(data.cash).toBe(balance("1000").plus(balance("1010")).toFixed(2));
    expect(data.receivables.total).toBe(balance("1100").toFixed(2));
    expect(data.payables).toBe(balance("2000").negated().toFixed(2));
    expect((await balanceSheet(prisma, { to: NOW })).balanced).toBe(true);
  });

  it("the monthly series adds up to the reports, and closing cash ties to the cash flow", async () => {
    await scenario();
    const { months } = await finance();
    expect(months).toHaveLength(12);
    const sum = (key: "revenue" | "expenses") => months.reduce((total, m) => total.plus(m[key]), new Decimal(0)).toFixed(2);
    const range = periodRange("last12");
    const report = await profitAndLoss(prisma, { from: range.from, to: range.to });
    expect(sum("revenue")).toBe(report.revenue.total);
    expect(sum("expenses")).toBe(report.expenses.total);
    const flow = await cashFlow(prisma, { from: range.from, to: range.to });
    expect(months.at(-1)!.closingCash).toBe(flow.closing);
    // A journal from before the window still counts in opening cash.
    expect(flow.opening).toBe("50000.00");
    expect(new Decimal(months[0].closingCash).gte("50000")).toBe(true);
    expect(months[0].month).toBe(range.from.toISOString().slice(0, 7));
    expect(months.at(-1)!.month).toBe(NOW.toISOString().slice(0, 7));
  });

  it("places journals in the right month, including the first and last moments", async () => {
    await journal(new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth() - 1, 1)), "First", "1010", "4000", "1.00");
    await journal(new Date(Date.UTC(NOW.getUTCFullYear(), NOW.getUTCMonth(), 0, 23, 59, 59)), "Last", "1010", "4000", "2.00");
    const { months } = await finance();
    expect(months.at(-2)!.revenue).toBe("3.00");
    expect(months.at(-1)!.revenue).toBe("0.00");
  });

  it("a reversal takes a figure back out", async () => {
    const entry = await journal(NOW, "Sale", "1010", "4000", "500.00");
    expect((await finance()).revenue).toBe("500.00");
    await reverseManualJournal(prisma, clerk, entry.id, { date: NOW, reason: "Mistake" });
    expect(await finance()).toMatchObject({ revenue: "0.00", cash: "0.00" });
  });

  it("is exact with amounts floats get wrong", async () => {
    await journal(NOW, "A", "1010", "4000", "0.10");
    await journal(NOW, "B", "1010", "4000", "0.20");
    expect(await finance()).toMatchObject({ revenue: "0.30", cash: "0.30" });
  });
});

describe("receivables by age", () => {
  const due = (days: number) => new Date(NOW.getTime() - days * 86400000);
  const bucket = (data: Awaited<ReturnType<typeof finance>>, label: string) => data.receivables.buckets.find((b) => b.label === label)!;

  it("places each invoice by days overdue, in KES", async () => {
    await issued("100.00", { taxCode: "ZERO", dueAt: new Date(NOW.getTime() + 5 * 86400000) });
    await issued("200.00", { taxCode: "ZERO", dueAt: due(10) });
    await issued("300.00", { taxCode: "ZERO", dueAt: due(45) });
    await issued("400.00", { taxCode: "ZERO", dueAt: due(75) });
    await issued("500.00", { taxCode: "ZERO", dueAt: due(200) });
    const data = await finance();
    expect(data.receivables.buckets.map((b) => b.amount)).toEqual(["100.00", "200.00", "300.00", "400.00", "500.00"]);
    expect(data.receivables.overdueTotal).toBe("1400.00");
    expect(data.receivables.total).toBe("1500.00");
    expect(data.receivables.largestOverdue.map((row) => row.amount)).toEqual(["500.00", "400.00", "300.00", "200.00"]);
    expect(data.receivables.largestOverdue[0].daysOverdue).toBe(200);
  });

  it("follows part payments, reversed payments and voids", async () => {
    const invoice = await issued("100.00", { taxCode: "ZERO", dueAt: due(10) });
    const payment = await recordPayment(prisma, clerk, { invoiceId: invoice.id, amount: "30.00", date: NOW, bankAccountId: await account("1010") });
    expect(bucket(await finance(), "1-30 days")).toMatchObject({ amount: "70.00", count: 1 });
    await reversePayment(prisma, clerk, payment.id, { reason: "Bounced" });
    expect(bucket(await finance(), "1-30 days").amount).toBe("100.00");
    await voidInvoice(prisma, clerk, invoice.id, { reason: "Cancelled" });
    const data = await finance();
    expect(data.receivables.total).toBe("0.00");
    expect(bucket(data, "1-30 days").count).toBe(0);
    expect(data.receivables.largestOverdue).toEqual([]);
  });

  it("uses the KES amount for a foreign invoice, and clears on settling at another rate", async () => {
    await setExchangeRate(prisma, clerk, { currency: "USD", effectiveDate: due(5), rate: "130" });
    const invoice = await issued("100.00", { currency: "USD", taxCode: "ZERO", dueAt: due(1) });
    expect(bucket(await finance(), "1-30 days").amount).toBe("13000.00");
    await setExchangeRate(prisma, clerk, { currency: "USD", effectiveDate: NOW, rate: "140" });
    await recordPayment(prisma, clerk, { invoiceId: invoice.id, amount: "100.00", date: NOW, bankAccountId: await account("1010") });
    expect((await finance()).receivables.total).toBe("0.00");
  });

  it("shows a manual journal on the receivable as unallocated, so the total still ties", async () => {
    await issued("100.00", { taxCode: "ZERO" });
    await journal(NOW, "Opening balance", "1100", "3000", "250.00");
    const data = await finance();
    expect(data.receivables.unallocated).toBe("250.00");
    expect(data.receivables.total).toBe("350.00");
    const tb = await trialBalanceReport(prisma, { to: NOW });
    expect(tb.rows.find((r) => r.code === "1100")!.debit).toBe("350.00");
  });
});

describe("what each role receives", () => {
  it("sends financial figures only to roles with finance.read", async () => {
    const organisation = await createOrganisation(prisma, clerk, { name: "Acme" });
    await journal(NOW, "Sale", "1010", "4000", "12345.67");
    await createOpportunity(prisma, clerk, { organisationId: organisation.id, title: "Deal", value: "1000.00" });
    const data = async (roles: string[], email: string) => executiveDashboard(prisma, await actorFor(email, roles));

    const pm = await data(["PROJECT_MANAGER"], "pm@example.test");
    expect(pm.finance).toBeNull();
    expect(pm.sales).toBeNull();
    expect(pm.projects).not.toBeNull();
    expect(JSON.stringify(pm)).not.toContain("12345.67");

    const seller = await data(["BUSINESS_DEVELOPMENT"], "seller@example.test");
    expect(seller.finance).toBeNull();
    expect(seller.sales?.rows[0].pipeline).toBe("1000.00");
    expect(seller.projects).toBeNull();
    expect(JSON.stringify(seller)).not.toContain("12345.67");

    const marketer = await data(["MARKETING"], "marketer@example.test");
    expect(marketer).toMatchObject({ finance: null, sales: null, projects: null });
    expect(marketer.attention.campaigns).toBe(0);
    expect(marketer.attention.approvals).toBeNull();

    const founder = await data(["FOUNDER_DIRECTOR"], "founder@example.test");
    expect(founder.finance?.revenue).toBe("12345.67");
    expect(founder.attention.pendingLeave).toBeNull();

    const root = await data(["SUPER_ADMIN"], "root@example.test");
    expect(root.attention.pendingLeave).toBe(0);
  });

  it("counts only the person's own open tasks, without project tasks they cannot see", async () => {
    const hr = await actorFor("hr@example.test", ["HR"]);
    const organisation = await createOrganisation(prisma, clerk, { name: "Acme" });
    const project = await prisma.project.create({ data: { name: "P", organisationId: organisation.id } });
    await createTask(prisma, hr, { title: "Mine", assigneeId: hr.id });
    await createTask(prisma, hr, { title: "Done", assigneeId: hr.id, status: "DONE" });
    await createTask(prisma, hr, { title: "Theirs", assigneeId: approver.id });
    await prisma.task.create({ data: { title: "Hidden project task", assigneeId: hr.id, projectId: project.id } });
    expect((await executiveDashboard(prisma, hr)).attention.myTasks).toBe(1);
  });
});
