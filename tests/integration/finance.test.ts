import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import Decimal from "decimal.js";
import { PrismaClient } from "@prisma/client";
import { decideApproval, listApprovals } from "../../packages/services/src/approvals";
import { importStatement, matchStatementLine, parseStatementCsv, reconciliation, unmatchStatementLine } from "../../packages/services/src/bank";
import { createOrganisation } from "../../packages/services/src/crm";
import {
  createAccount, createBudget, createExpense, createInvoice, createTaxRate, createVendor, getInvoice, payExpense, recordPayment, reversePayment, setExchangeRate, setPaymentTermsDays,
  submitInvoice, updateAccount, updateDraftInvoice, updateTaxRate, voidExpense, voidInvoice,
} from "../../packages/services/src/finance";
import { loadSessionUser } from "../../packages/services/src/identity";
import {
  backfillInvoiceJournals, createDraftJournal, deleteDraftJournal, ensurePeriod, getJournal, postDraftJournal, reverseManualJournal, setPeriodLocked, updateDraftJournal,
} from "../../packages/services/src/ledger";
import { balanceSheet, budgetVsActual, cashFlow, profitAndLoss, trialBalanceReport } from "../../packages/services/src/reports";
import { createOpportunity, moveOpportunity } from "../../packages/services/src/sales";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();

async function actorFor(email: string, roles: string[]) {
  const user = await makeUser(prisma, email, roles);
  return (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
}
const account = async (code: string) => (await prisma.account.findUniqueOrThrow({ where: { code } })).id;
const TODAY = new Date();
const DAY = 86400000;
const ago = (days: number) => new Date(TODAY.getTime() - days * DAY);

type Actor = Awaited<ReturnType<typeof actorFor>>;
let clerk: Actor;
let approver: Actor;

async function issuedInvoice(input: { amount: string; currency?: string; taxCode?: string }) {
  const organisation = await prisma.organisation.findFirst() ?? await createOrganisation(prisma, clerk, { name: "Acme" });
  const invoice = await createInvoice(prisma, clerk, {
    organisationId: organisation.id, currency: input.currency,
    items: [{ description: "Work", quantity: "1", unitPrice: input.amount, taxCode: input.taxCode ?? "VAT16" }],
  });
  await submitInvoice(prisma, clerk, invoice.id);
  const [approval] = await listApprovals(prisma, "PENDING");
  await decideApproval(prisma, approver, approval.id, { approved: true });
  return prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
}

async function linesOf(journalId: string | null) {
  const entry = await getJournal(prisma, journalId!);
  return Object.fromEntries(entry.lines.map((line) => [line.account.code, { debit: line.debit.toFixed(2), credit: line.credit.toFixed(2) }]));
}

beforeAll(() => assertTestDatabase());
beforeEach(async () => {
  await resetDatabase(prisma);
  clerk = await actorFor("clerk@example.test", ["FINANCE"]);
  approver = await actorFor("approver@example.test", ["FINANCE"]);
});
afterAll(() => prisma.$disconnect());

describe("the database protects posted journals by itself", () => {
  async function posted() {
    const cash = await account("1010");
    const capital = await account("3000");
    const draft = await createDraftJournal(prisma, clerk, { date: TODAY, description: "Capital", lines: [{ accountId: cash, debit: "100.00", credit: "0" }, { accountId: capital, debit: "0", credit: "100.00" }] });
    return postDraftJournal(prisma, clerk, draft.id);
  }

  it("refuses to change or delete a posted journal, even bypassing the application", async () => {
    const entry = await posted();
    await expect(prisma.journalEntry.update({ where: { id: entry.id }, data: { description: "Tampered" } })).rejects.toThrow(/cannot be changed/);
    await expect(prisma.journalEntry.update({ where: { id: entry.id }, data: { status: "DRAFT" } })).rejects.toThrow(/cannot be changed/);
    await expect(prisma.journalEntry.delete({ where: { id: entry.id } })).rejects.toThrow(/cannot be deleted/);
    await expect(prisma.$executeRawUnsafe(`UPDATE "JournalEntry" SET "description" = 'Tampered' WHERE "id" = '${entry.id}'`)).rejects.toThrow(/cannot be changed/);
  });

  it("refuses to change, add or remove lines on a posted journal", async () => {
    const entry = await posted();
    const line = await prisma.journalLine.findFirstOrThrow({ where: { entryId: entry.id } });
    await expect(prisma.journalLine.update({ where: { id: line.id }, data: { debit: "999.00" } })).rejects.toThrow(/cannot be changed/);
    await expect(prisma.journalLine.delete({ where: { id: line.id } })).rejects.toThrow(/cannot be changed/);
    await expect(prisma.journalLine.create({ data: { entryId: entry.id, accountId: line.accountId, debit: "1.00" } })).rejects.toThrow(/cannot be changed/);
  });

  it("refuses to move a line from a posted journal to a draft", async () => {
    const entry = await posted();
    const line = await prisma.journalLine.findFirstOrThrow({ where: { entryId: entry.id } });
    const draft = await createDraftJournal(prisma, clerk, { date: TODAY, description: "Draft", lines: [{ accountId: line.accountId, debit: "1.00", credit: "0" }, { accountId: line.accountId, debit: "0", credit: "1.00" }] });
    await expect(prisma.journalLine.update({ where: { id: line.id }, data: { entryId: draft.id } })).rejects.toThrow(/cannot be changed/);
  });

  it("refuses to post an unbalanced journal directly, or create one already posted", async () => {
    const cash = await account("1010");
    const capital = await account("3000");
    const draft = await createDraftJournal(prisma, clerk, { date: TODAY, description: "Bad", lines: [{ accountId: cash, debit: "100.00", credit: "0" }, { accountId: capital, debit: "0", credit: "99.00" }] });
    await expect(prisma.journalEntry.update({ where: { id: draft.id }, data: { status: "POSTED" } })).rejects.toThrow(/does not balance/);
    const period = await ensurePeriod(prisma, TODAY);
    await expect(prisma.journalEntry.create({ data: { periodId: period.id, reference: "X", date: TODAY, description: "X", status: "POSTED" } })).rejects.toThrow(/created as a draft/);
  });

  it("refuses a two-sided or empty line", async () => {
    const cash = await account("1010");
    const period = await ensurePeriod(prisma, TODAY);
    const entry = await prisma.journalEntry.create({ data: { periodId: period.id, reference: "Y", date: TODAY, description: "Y" } });
    await expect(prisma.journalLine.create({ data: { entryId: entry.id, accountId: cash, debit: "5", credit: "5" } })).rejects.toThrow();
    await expect(prisma.journalLine.create({ data: { entryId: entry.id, accountId: cash } })).rejects.toThrow();
  });
});

describe("manual journals", () => {
  const lines = async (debit = "250.00", credit = "250.00") => [
    { accountId: await account("1010"), debit, credit: "0" },
    { accountId: await account("3000"), debit: "0", credit },
  ];

  it("can be edited and deleted as drafts, posted once, then neither", async () => {
    const draft = await createDraftJournal(prisma, clerk, { date: TODAY, description: "Draft", lines: await lines("1.00", "2.00") });
    await expect(postDraftJournal(prisma, clerk, draft.id)).rejects.toThrow(/unbalanced/);
    await updateDraftJournal(prisma, clerk, draft.id, { date: TODAY, description: "Fixed", lines: await lines() });
    const posted = await postDraftJournal(prisma, clerk, draft.id);
    expect(posted.status).toBe("POSTED");
    expect(posted.postedById).toBe(clerk.id);
    await expect(postDraftJournal(prisma, clerk, draft.id)).rejects.toThrow(/already posted/);
    await expect(updateDraftJournal(prisma, clerk, draft.id, { date: TODAY, description: "No", lines: await lines() })).rejects.toThrow(/Reverse it/);
    await expect(deleteDraftJournal(prisma, clerk, draft.id)).rejects.toThrow(/Reverse it/);

    const other = await createDraftJournal(prisma, clerk, { date: TODAY, description: "Gone", lines: await lines() });
    await deleteDraftJournal(prisma, clerk, other.id);
    expect(await prisma.journalEntry.count({ where: { id: other.id } })).toBe(0);
  });

  it("reverses with a new journal that cancels the original, which stays untouched", async () => {
    const draft = await createDraftJournal(prisma, clerk, { date: TODAY, description: "Original", lines: await lines() });
    await postDraftJournal(prisma, clerk, draft.id);
    const before = JSON.stringify(await linesOf(draft.id));
    const reversal = await reverseManualJournal(prisma, clerk, draft.id, { date: TODAY, reason: "Mistake" });
    expect(JSON.stringify(await linesOf(draft.id))).toBe(before);
    expect((await getJournal(prisma, draft.id)).reversedBy?.id).toBe(reversal.id);
    expect(await linesOf(reversal.id)).toEqual({ "1010": { debit: "0.00", credit: "250.00" }, "3000": { debit: "250.00", credit: "0.00" } });
    const { rows } = await trialBalanceReport(prisma, { to: TODAY });
    expect(rows).toEqual([]);
  });

  it("can only be reversed once, even concurrently, and a reversal cannot be reversed", async () => {
    const draft = await createDraftJournal(prisma, clerk, { date: TODAY, description: "Once", lines: await lines() });
    await postDraftJournal(prisma, clerk, draft.id);
    const results = await Promise.allSettled([1, 2, 3].map(() => reverseManualJournal(prisma, clerk, draft.id, { date: TODAY, reason: "Twice" })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const reversal = await prisma.journalEntry.findFirstOrThrow({ where: { reversesId: draft.id } });
    await expect(reverseManualJournal(prisma, clerk, reversal.id, { date: TODAY, reason: "Again" })).rejects.toThrow(/cannot itself be reversed/);
    expect((await trialBalanceReport(prisma, { to: TODAY })).rows).toEqual([]);
  });

  it("refuses a draft-only reversal and an inactive account", async () => {
    const draft = await createDraftJournal(prisma, clerk, { date: TODAY, description: "Draft", lines: await lines() });
    await expect(reverseManualJournal(prisma, clerk, draft.id, { date: TODAY, reason: "x" })).rejects.toThrow(/Only a posted/);
    const salaries = await account("5100");
    await updateAccount(prisma, clerk, salaries, { active: false });
    await expect(createDraftJournal(prisma, clerk, { date: TODAY, description: "x", lines: [{ accountId: salaries, debit: "1.00", credit: "0" }, { accountId: await account("1010"), debit: "0", credit: "1.00" }] })).rejects.toThrow(/inactive/);
  });

  it("refuses lines with both or neither side filled", async () => {
    const cash = await account("1010");
    await expect(createDraftJournal(prisma, clerk, { date: TODAY, description: "x", lines: [{ accountId: cash, debit: "1", credit: "1" }, { accountId: cash, debit: "0", credit: "0" }] })).rejects.toThrow(/exactly one/);
  });
});

describe("period locking", () => {
  it("blocks posting in a locked month, and unlocking needs a reason", async () => {
    const period = await ensurePeriod(prisma, TODAY);
    await setPeriodLocked(prisma, approver, period.id, true);
    await expect(setPeriodLocked(prisma, approver, period.id, true)).rejects.toThrow(/already locked/);
    const draft = await createDraftJournal(prisma, clerk, { date: TODAY, description: "Late", lines: [{ accountId: await account("1010"), debit: "5.00", credit: "0" }, { accountId: await account("3000"), debit: "0", credit: "5.00" }] });
    await expect(postDraftJournal(prisma, clerk, draft.id)).rejects.toThrow(/locked/);
    await expect(setPeriodLocked(prisma, approver, period.id, false)).rejects.toThrow(/reason/);
    await setPeriodLocked(prisma, approver, period.id, false, "Audit correction");
    await expect(postDraftJournal(prisma, clerk, draft.id)).resolves.toBeTruthy();
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "period.unlock" } });
    expect(log.meta).toEqual({ reason: "Audit correction" });
  });

  it("lets a journal in a locked month be corrected by a reversal dated in an open one", async () => {
    const lastMonth = new Date(Date.UTC(TODAY.getUTCFullYear(), TODAY.getUTCMonth() - 1, 15));
    const draft = await createDraftJournal(prisma, clerk, { date: lastMonth, description: "Old", lines: [{ accountId: await account("1010"), debit: "5.00", credit: "0" }, { accountId: await account("3000"), debit: "0", credit: "5.00" }] });
    await postDraftJournal(prisma, clerk, draft.id);
    await setPeriodLocked(prisma, approver, (await ensurePeriod(prisma, lastMonth)).id, true);
    await expect(reverseManualJournal(prisma, clerk, draft.id, { date: lastMonth, reason: "x" })).rejects.toThrow(/locked/);
    await expect(reverseManualJournal(prisma, clerk, draft.id, { date: TODAY, reason: "x" })).resolves.toBeTruthy();
  });

  it("holds under a race: nothing posts once a lock has committed", async () => {
    const period = await ensurePeriod(prisma, TODAY);
    const cash = await account("1010");
    const capital = await account("3000");
    const posted = () => prisma.journalEntry.count({ where: { status: "POSTED" } });
    for (let round = 0; round < 5; round++) {
      const drafts = await Promise.all(Array.from({ length: 6 }, (_, i) => createDraftJournal(prisma, clerk, { date: TODAY, description: `R${round}-${i}`, lines: [{ accountId: cash, debit: "1.00", credit: "0" }, { accountId: capital, debit: "0", credit: "1.00" }] })));
      // Counted the moment the lock commits. Any posting that lands later has broken the lock.
      const atLock = setPeriodLocked(prisma, approver, period.id, true).then(posted);
      const results = await Promise.allSettled(drafts.map((draft) => postDraftJournal(prisma, clerk, draft.id)));
      const countAtLock = await atLock;
      expect(await posted(), `round ${round}`).toBe(countAtLock);
      for (const result of results) {
        if (result.status === "rejected") expect(String(result.reason)).toMatch(/locked/);
      }
      await setPeriodLocked(prisma, approver, period.id, false, "Next round");
    }
  });
});

describe("issuing an invoice", () => {
  it("posts Dr receivable, Cr revenue, Cr VAT only when approved", async () => {
    const invoice = await issuedInvoice({ amount: "1000.00" });
    expect(invoice.status).toBe("ISSUED");
    expect(await linesOf(invoice.journalEntryId)).toEqual({
      "1100": { debit: "1160.00", credit: "0.00" }, "4000": { debit: "0.00", credit: "1000.00" }, "2100": { debit: "0.00", credit: "160.00" },
    });
    expect((await prisma.journalEntry.findUniqueOrThrow({ where: { id: invoice.journalEntryId! } })).sourceId).toBe(invoice.id);
  });

  it("posts nothing while pending or when rejected", async () => {
    const organisation = await createOrganisation(prisma, clerk, { name: "Acme" });
    const invoice = await createInvoice(prisma, clerk, { organisationId: organisation.id, items: [{ description: "W", quantity: "1", unitPrice: "10", taxCode: "VAT16" }] });
    await submitInvoice(prisma, clerk, invoice.id);
    expect(await prisma.journalEntry.count()).toBe(0);
    const [approval] = await listApprovals(prisma, "PENDING");
    await decideApproval(prisma, approver, approval.id, { approved: false, note: "No" });
    expect(await prisma.journalEntry.count()).toBe(0);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).status).toBe("DRAFT");
  });

  it("leaves the approval pending if the journal cannot post: locked period or missing rate", async () => {
    const organisation = await createOrganisation(prisma, clerk, { name: "Acme" });
    const invoice = await createInvoice(prisma, clerk, { organisationId: organisation.id, currency: "USD", items: [{ description: "W", quantity: "1", unitPrice: "10", taxCode: "VAT16" }] });
    await submitInvoice(prisma, clerk, invoice.id);
    const [approval] = await listApprovals(prisma, "PENDING");
    await expect(decideApproval(prisma, approver, approval.id, { approved: true })).rejects.toThrow(/No USD exchange rate/);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).status).toBe("PENDING_APPROVAL");
    expect((await prisma.approvalRequest.findUniqueOrThrow({ where: { id: approval.id } })).status).toBe("PENDING");

    await setExchangeRate(prisma, clerk, { currency: "USD", effectiveDate: ago(1), rate: "130" });
    await setPeriodLocked(prisma, approver, (await ensurePeriod(prisma, TODAY)).id, true);
    await expect(decideApproval(prisma, approver, approval.id, { approved: true })).rejects.toThrow(/locked/);
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).status).toBe("PENDING_APPROVAL");
    expect(await prisma.journalEntry.count({ where: { status: "POSTED" } })).toBe(0);
  });

  it("works from a won deal through to the ledger", async () => {
    const organisation = await createOrganisation(prisma, clerk, { name: "Acme" });
    const seller = await actorFor("seller@example.test", ["BUSINESS_DEVELOPMENT"]);
    const deal = await createOpportunity(prisma, seller, { organisationId: organisation.id, title: "Deal", value: "5000.00" });
    await moveOpportunity(prisma, seller, deal.id, { stage: "WON" });
    expect(await prisma.journalEntry.count()).toBe(0);
    const [approval] = await listApprovals(prisma, "PENDING");
    await decideApproval(prisma, approver, approval.id, { approved: true });
    const invoice = await prisma.invoice.findFirstOrThrow();
    expect((await linesOf(invoice.journalEntryId))["1100"].debit).toBe("5800.00");
  });

  it("uses the invoice's due date, otherwise the configured payment terms", async () => {
    await setPaymentTermsDays(prisma, clerk, 14);
    const invoice = await issuedInvoice({ amount: "10" });
    const days = Math.round((invoice.dueAt!.getTime() - invoice.issuedAt!.getTime()) / DAY);
    expect(days).toBe(14);
  });

  it("refuses a zero-value invoice, and only drafts can be edited", async () => {
    const organisation = await createOrganisation(prisma, clerk, { name: "Acme" });
    const zero = await createInvoice(prisma, clerk, { organisationId: organisation.id, items: [{ description: "W", quantity: "1", unitPrice: "10", discount: "10", taxCode: "VAT16" }] });
    await expect(submitInvoice(prisma, clerk, zero.id)).rejects.toThrow(/above zero/);
    const updated = await updateDraftInvoice(prisma, clerk, zero.id, { items: [{ description: "W", quantity: "2", unitPrice: "10", taxCode: "VAT16" }] });
    expect(updated.total.toFixed(2)).toBe("23.20");
    const issued = await issuedInvoice({ amount: "10" });
    await expect(updateDraftInvoice(prisma, clerk, issued.id, { items: [{ description: "W", quantity: "1", unitPrice: "1", taxCode: "VAT16" }] })).rejects.toThrow(/Only a draft/);
  });

  it("voids through a reversal, keeps its number, and cannot be voided twice", async () => {
    const invoice = await issuedInvoice({ amount: "100" });
    await voidInvoice(prisma, clerk, invoice.id, { reason: "Duplicate" });
    const voided = await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } });
    expect(voided.status).toBe("VOID");
    expect(voided.number).toBe(invoice.number);
    expect((await trialBalanceReport(prisma, { to: TODAY })).rows).toEqual([]);
    await expect(voidInvoice(prisma, clerk, invoice.id, { reason: "Again" })).rejects.toThrow(/already void/);
    await expect(recordPayment(prisma, clerk, { invoiceId: invoice.id, amount: "1", date: TODAY, bankAccountId: await account("1010") })).rejects.toThrow(/Only an issued/);
  });

  it("backfills journals only for issued invoices that have none, and is safe to re-run", async () => {
    const organisation = await createOrganisation(prisma, clerk, { name: "Acme" });
    await prisma.invoice.create({ data: { number: "OLD-1", organisationId: organisation.id, status: "ISSUED", subtotal: "100", tax: "16", total: "116", issuedAt: ago(1) } });
    await prisma.invoice.create({ data: { number: "OLD-2", organisationId: organisation.id, status: "DRAFT", subtotal: "1", tax: "0", total: "1" } });
    expect(await backfillInvoiceJournals(prisma)).toEqual([{ number: "OLD-1", ok: true }]);
    expect(await backfillInvoiceJournals(prisma)).toEqual([]);
    const old = await prisma.invoice.findUniqueOrThrow({ where: { number: "OLD-1" } });
    expect((await linesOf(old.journalEntryId))["1100"].debit).toBe("116.00");
    expect((await prisma.journalEntry.findUniqueOrThrow({ where: { id: old.journalEntryId! } })).date.toISOString().slice(0, 10)).toBe(old.issuedAt!.toISOString().slice(0, 10));
  });
});

describe("payments", () => {
  it("posts, tracks the balance, and marks the invoice paid", async () => {
    const invoice = await issuedInvoice({ amount: "1000.00" });
    const bank = await account("1010");
    const first = await recordPayment(prisma, clerk, { invoiceId: invoice.id, amount: "160.00", date: TODAY, bankAccountId: bank });
    expect(await linesOf(first.journalEntryId)).toEqual({ "1010": { debit: "160.00", credit: "0.00" }, "1100": { debit: "0.00", credit: "160.00" } });
    let state = await getInvoice(prisma, invoice.id);
    expect(state.status).toBe("PARTIALLY_PAID");
    expect(state.balance).toBe("1000.00");
    await recordPayment(prisma, clerk, { invoiceId: invoice.id, amount: "1000.00", date: TODAY, bankAccountId: bank });
    state = await getInvoice(prisma, invoice.id);
    expect(state.status).toBe("PAID");
    expect(state.balance).toBe("0.00");
    const tb = await trialBalanceReport(prisma, { to: TODAY });
    expect(tb.rows.find((row) => row.code === "1100")).toBeUndefined();
  });

  it("refuses an overpayment, including when two arrive together", async () => {
    const invoice = await issuedInvoice({ amount: "100.00" });
    const bank = await account("1010");
    await expect(recordPayment(prisma, clerk, { invoiceId: invoice.id, amount: "116.01", date: TODAY, bankAccountId: bank })).rejects.toThrow(/more than/);
    const results = await Promise.allSettled([1, 2, 3].map(() => recordPayment(prisma, clerk, { invoiceId: invoice.id, amount: "116.00", date: TODAY, bankAccountId: bank })));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await getInvoice(prisma, invoice.id)).balance).toBe("0.00");
    expect(await prisma.payment.count()).toBe(1);
  });

  it("refuses a duplicate reference, a non-bank account, and a date before the invoice", async () => {
    const invoice = await issuedInvoice({ amount: "100.00" });
    const bank = await account("1010");
    await recordPayment(prisma, clerk, { invoiceId: invoice.id, amount: "1.00", date: TODAY, bankAccountId: bank, providerRef: "REF1" });
    await expect(recordPayment(prisma, clerk, { invoiceId: invoice.id, amount: "1.00", date: TODAY, bankAccountId: bank, providerRef: "REF1" })).rejects.toThrow(/already exists/);
    await expect(recordPayment(prisma, clerk, { invoiceId: invoice.id, amount: "1.00", date: TODAY, bankAccountId: await account("4000") })).rejects.toThrow(/cash or bank/);
    await expect(recordPayment(prisma, clerk, { invoiceId: invoice.id, amount: "1.00", date: ago(40), bankAccountId: bank })).rejects.toThrow(/before the invoice/);
    expect(await prisma.payment.count()).toBe(1);
  });

  it("reverses in the ledger, restores the balance, and blocks voiding until reversed", async () => {
    const invoice = await issuedInvoice({ amount: "100.00" });
    const payment = await recordPayment(prisma, clerk, { invoiceId: invoice.id, amount: "116.00", date: TODAY, bankAccountId: await account("1010") });
    await expect(voidInvoice(prisma, clerk, invoice.id, { reason: "x" })).rejects.toThrow(/Reverse this invoice's payments/);
    await reversePayment(prisma, clerk, payment.id, { reason: "Bounced" });
    const state = await getInvoice(prisma, invoice.id);
    expect(state.status).toBe("ISSUED");
    expect(state.balance).toBe("116.00");
    await expect(reversePayment(prisma, clerk, payment.id, { reason: "Again" })).rejects.toThrow(/already reversed/);
    await expect(reverseManualJournal(prisma, clerk, payment.journalEntryId!, { date: TODAY, reason: "x" })).rejects.toThrow(/belongs to a payment/);
    await expect(voidInvoice(prisma, clerk, invoice.id, { reason: "Now fine" })).resolves.toBeUndefined();
  });
});

describe("multi-currency", () => {
  const usdInvoice = async () => {
    await setExchangeRate(prisma, clerk, { currency: "USD", effectiveDate: ago(5), rate: "130" });
    return issuedInvoice({ amount: "100.00", currency: "USD" });
  };

  it("converts to KES at the issue rate, and refuses a guessed rate", async () => {
    const invoice = await usdInvoice();
    expect(invoice.exchangeRate?.toFixed(2)).toBe("130.00");
    expect(await linesOf(invoice.journalEntryId)).toEqual({
      "1100": { debit: "15080.00", credit: "0.00" }, "4000": { debit: "0.00", credit: "13000.00" }, "2100": { debit: "0.00", credit: "2080.00" },
    });
    await expect(setExchangeRate(prisma, clerk, { currency: "KES", effectiveDate: TODAY, rate: "2" })).rejects.toThrow(/base currency/);
    await expect(setExchangeRate(prisma, clerk, { currency: "USD", effectiveDate: TODAY, rate: "0" })).rejects.toThrow(/above zero/);
  });

  it("books a gain when the rate rises before payment", async () => {
    const invoice = await usdInvoice();
    await setExchangeRate(prisma, clerk, { currency: "USD", effectiveDate: TODAY, rate: "135" });
    const payment = await recordPayment(prisma, clerk, { invoiceId: invoice.id, amount: "116.00", date: TODAY, bankAccountId: await account("1010") });
    expect(await linesOf(payment.journalEntryId)).toEqual({
      "1010": { debit: "15660.00", credit: "0.00" }, "1100": { debit: "0.00", credit: "15080.00" }, "4900": { debit: "0.00", credit: "580.00" },
    });
  });

  it("books a loss when it falls", async () => {
    const invoice = await usdInvoice();
    await setExchangeRate(prisma, clerk, { currency: "USD", effectiveDate: TODAY, rate: "125" });
    const payment = await recordPayment(prisma, clerk, { invoiceId: invoice.id, amount: "116.00", date: TODAY, bankAccountId: await account("1010") });
    expect((await linesOf(payment.journalEntryId))["4900"]).toEqual({ debit: "580.00", credit: "0.00" });
  });

  it("clears the receivable to exactly zero despite rounding across part payments", async () => {
    await setExchangeRate(prisma, clerk, { currency: "USD", effectiveDate: ago(5), rate: "129.33333333" });
    const invoice = await issuedInvoice({ amount: "33.33", currency: "USD", taxCode: "ZERO" });
    const bank = await account("1010");
    await recordPayment(prisma, clerk, { invoiceId: invoice.id, amount: "11.11", date: TODAY, bankAccountId: bank });
    await recordPayment(prisma, clerk, { invoiceId: invoice.id, amount: "11.11", date: TODAY, bankAccountId: bank });
    await recordPayment(prisma, clerk, { invoiceId: invoice.id, amount: "11.11", date: TODAY, bankAccountId: bank });
    const ar = (await trialBalanceReport(prisma, { to: TODAY })).rows.find((row) => row.code === "1100");
    expect(ar).toBeUndefined();
    expect((await balanceSheet(prisma, { to: TODAY })).balanced).toBe(true);
  });

  it("uses the newest rate on or before the date, and keeps posted amounts when rates change", async () => {
    await setExchangeRate(prisma, clerk, { currency: "USD", effectiveDate: ago(10), rate: "120" });
    await setExchangeRate(prisma, clerk, { currency: "USD", effectiveDate: ago(1), rate: "130" });
    await setExchangeRate(prisma, clerk, { currency: "USD", effectiveDate: new Date(TODAY.getTime() + 5 * DAY), rate: "999" });
    const invoice = await issuedInvoice({ amount: "1.00", currency: "USD", taxCode: "ZERO" });
    expect((await linesOf(invoice.journalEntryId))["1100"].debit).toBe("130.00");
    await setExchangeRate(prisma, clerk, { currency: "USD", effectiveDate: ago(1), rate: "1" });
    expect((await linesOf(invoice.journalEntryId))["1100"].debit).toBe("130.00");
  });
});

describe("expenses", () => {
  it("credits payable when unpaid and bank when paid, recovering VAT", async () => {
    const vendor = await createVendor(prisma, clerk, { name: "Landlord Ltd" });
    await expect(createVendor(prisma, clerk, { name: "LANDLORD LIMITED" })).rejects.toThrow(/already exists/);
    const unpaid = await createExpense(prisma, clerk, { vendorId: vendor.id, accountId: await account("5200"), date: TODAY, description: "Rent", amount: "1000.00", taxCode: "VAT16" });
    expect(unpaid.status).toBe("UNPAID");
    expect(await linesOf(unpaid.journalEntryId)).toEqual({ "5200": { debit: "1000.00", credit: "0.00" }, "1200": { debit: "160.00", credit: "0.00" }, "2000": { debit: "0.00", credit: "1160.00" } });

    const paid = await createExpense(prisma, clerk, { accountId: await account("5300"), date: TODAY, description: "Power", amount: "100.00", taxCode: "EXEMPT", paidFromAccountId: await account("1010") });
    expect(paid.status).toBe("PAID");
    expect(await linesOf(paid.journalEntryId)).toEqual({ "5300": { debit: "100.00", credit: "0.00" }, "1010": { debit: "0.00", credit: "100.00" } });
  });

  it("pays once, and voids by reversing every journal", async () => {
    const expense = await createExpense(prisma, clerk, { accountId: await account("5200"), date: TODAY, description: "Rent", amount: "100.00", taxCode: "ZERO" });
    const bank = await account("1010");
    const paid = await payExpense(prisma, clerk, expense.id, { date: TODAY, paidFromAccountId: bank });
    expect(await linesOf(paid.paymentJournalId)).toEqual({ "2000": { debit: "100.00", credit: "0.00" }, "1010": { debit: "0.00", credit: "100.00" } });
    await expect(payExpense(prisma, clerk, expense.id, { date: TODAY, paidFromAccountId: bank })).rejects.toThrow(/Only an unpaid/);
    await voidExpense(prisma, clerk, expense.id, { reason: "Duplicate" });
    expect((await trialBalanceReport(prisma, { to: TODAY })).rows).toEqual([]);
    await expect(voidExpense(prisma, clerk, expense.id, { reason: "Again" })).rejects.toThrow(/already void/);
  });

  it("books exchange differences on foreign bills, the opposite way to receipts", async () => {
    await setExchangeRate(prisma, clerk, { currency: "USD", effectiveDate: ago(5), rate: "130" });
    const expense = await createExpense(prisma, clerk, { accountId: await account("5400"), date: ago(1), description: "SaaS", amount: "10.00", currency: "USD", taxCode: "ZERO" });
    await setExchangeRate(prisma, clerk, { currency: "USD", effectiveDate: TODAY, rate: "135" });
    const paid = await payExpense(prisma, clerk, expense.id, { date: TODAY, paidFromAccountId: await account("1010") });
    // It cost more KES to settle, so that is a loss.
    expect(await linesOf(paid.paymentJournalId)).toEqual({ "2000": { debit: "1300.00", credit: "0.00" }, "1010": { debit: "0.00", credit: "1350.00" }, "4900": { debit: "50.00", credit: "0.00" } });
  });

  it("refuses the wrong kind of account and a non-positive amount", async () => {
    await expect(createExpense(prisma, clerk, { accountId: await account("4000"), date: TODAY, description: "x", amount: "1", taxCode: "ZERO" })).rejects.toThrow(/expense or asset/);
    await expect(createExpense(prisma, clerk, { accountId: await account("1010"), date: TODAY, description: "x", amount: "1", taxCode: "ZERO" })).rejects.toThrow(/expense or asset/);
    await expect(createExpense(prisma, clerk, { accountId: await account("5200"), date: TODAY, description: "x", amount: "0", taxCode: "ZERO" })).rejects.toThrow(/above zero/);
    expect(await prisma.expense.count()).toBe(0);
  });
});

describe("reports", () => {
  async function scenario() {
    const capital = await createDraftJournal(prisma, clerk, { date: ago(20), description: "Capital", lines: [{ accountId: await account("1010"), debit: "10000.00", credit: "0" }, { accountId: await account("3000"), debit: "0", credit: "10000.00" }] });
    await postDraftJournal(prisma, clerk, capital.id);
    const invoice = await issuedInvoice({ amount: "1000.00" });
    await recordPayment(prisma, clerk, { invoiceId: invoice.id, amount: "580.00", date: TODAY, bankAccountId: await account("1010") });
    await createExpense(prisma, clerk, { accountId: await account("5200"), date: TODAY, description: "Rent", amount: "300.00", taxCode: "VAT16", paidFromAccountId: await account("1010") });
    await createExpense(prisma, clerk, { accountId: await account("1500"), date: TODAY, description: "Laptop", amount: "2000.00", taxCode: "ZERO", paidFromAccountId: await account("1010") });
    await createExpense(prisma, clerk, { accountId: await account("5400"), date: TODAY, description: "Unpaid", amount: "50.00", taxCode: "ZERO" });
    await createDraftJournal(prisma, clerk, { date: TODAY, description: "Draft must be ignored", lines: [{ accountId: await account("1010"), debit: "99999.00", credit: "0" }, { accountId: await account("4000"), debit: "0", credit: "99999.00" }] });
  }

  it("trial balance balances and ignores drafts", async () => {
    await scenario();
    const tb = await trialBalanceReport(prisma, { to: TODAY });
    expect(tb.balanced).toBe(true);
    expect(tb.totalDebit).toBe(tb.totalCredit);
    const row = (code: string) => tb.rows.find((r) => r.code === code)!;
    // 10000 + 580 - 348 (300 + VAT) - 2000.
    expect(row("1010").debit).toBe("8232.00");
    expect(row("1100").debit).toBe("580.00");
    expect(row("4000").credit).toBe("1000.00");
  });

  it("profit and loss adds up, and respects the period", async () => {
    await scenario();
    const pnl = await profitAndLoss(prisma, { from: ago(1), to: TODAY });
    expect(pnl.revenue.total).toBe("1000.00");
    expect(pnl.expenses.total).toBe("350.00");
    expect(pnl.netProfit).toBe("650.00");
    expect((await profitAndLoss(prisma, { from: ago(400), to: ago(300) })).netProfit).toBe("0.00");
  });

  it("the balance sheet balances, with earnings carried into equity", async () => {
    await scenario();
    const bs = await balanceSheet(prisma, { to: TODAY });
    expect(bs.balanced).toBe(true);
    expect(bs.assets.total).toBe(bs.totalLiabilitiesAndEquity);
    expect(bs.equity.currentEarnings).toBe("650.00");
    // Before today only the capital existed.
    const earlier = await balanceSheet(prisma, { to: ago(2) });
    expect(earlier.assets.total).toBe("10000.00");
    expect(earlier.balanced).toBe(true);
  });

  it("cash flow classifies movements and ties to the bank balance", async () => {
    await scenario();
    const flow = await cashFlow(prisma, { from: ago(30), to: TODAY });
    const section = (name: string) => flow.sections.find((s) => s.category === name)!;
    expect(section("FINANCING").total).toBe("10000.00");
    expect(section("INVESTING").total).toBe("-2000.00");
    // 580 received, 348 paid.
    expect(section("OPERATING").total).toBe("232.00");
    expect(flow.opening).toBe("0.00");
    const cashBalance = (await trialBalanceReport(prisma, { to: TODAY })).rows.find((r) => r.code === "1010")!.debit;
    expect(flow.closing).toBe(cashBalance);
    const later = await cashFlow(prisma, { from: ago(1), to: TODAY });
    expect(later.opening).toBe("10000.00");
    expect(later.closing).toBe(cashBalance);
  });

  it("stays in balance across many documents with awkward amounts and rates", async () => {
    await setExchangeRate(prisma, clerk, { currency: "USD", effectiveDate: ago(5), rate: "129.71" });
    const bank = await account("1010");
    const amounts = ["0.01", "0.05", "0.33", "1.01", "33.33", "99.99", "1234.56", "77777.77"];
    for (const [index, amount] of amounts.entries()) {
      const currency = index % 2 ? "USD" : "KES";
      const invoice = await issuedInvoice({ amount, currency });
      const total = new Decimal(invoice.total.toString());
      if (index % 3 === 0) await recordPayment(prisma, clerk, { invoiceId: invoice.id, amount: total.toFixed(2), date: TODAY, bankAccountId: bank });
      await createExpense(prisma, clerk, { accountId: await account("5000"), date: TODAY, description: `E${index}`, amount, currency, taxCode: "VAT16", paidFromAccountId: index % 2 ? bank : null });
    }
    expect((await trialBalanceReport(prisma, { to: TODAY })).balanced).toBe(true);
    const bs = await balanceSheet(prisma, { to: TODAY });
    expect(bs.balanced).toBe(true);
    const flow = await cashFlow(prisma, { from: ago(30), to: TODAY });
    const cash = (await trialBalanceReport(prisma, { to: TODAY })).rows.find((r) => r.code === "1010");
    const balance = cash ? new Decimal(cash.debit).minus(cash.credit) : new Decimal(0);
    expect(new Decimal(flow.closing).eq(balance)).toBe(true);
  });

  it("is empty, not invented, with no journals", async () => {
    expect((await trialBalanceReport(prisma, { to: TODAY })).rows).toEqual([]);
    expect((await profitAndLoss(prisma, { from: ago(30), to: TODAY })).netProfit).toBe("0.00");
    expect((await balanceSheet(prisma, { to: TODAY })).assets.total).toBe("0.00");
    expect((await cashFlow(prisma, { from: ago(30), to: TODAY })).closing).toBe("0.00");
  });
});

describe("budgets", () => {
  it("compares with posted actuals, with good news positive", async () => {
    const invoice = await issuedInvoice({ amount: "1000.00" });
    void invoice;
    await createExpense(prisma, clerk, { accountId: await account("5200"), date: TODAY, description: "Rent", amount: "700.00", taxCode: "ZERO" });
    const budget = await createBudget(prisma, clerk, {
      name: "Year", periodStart: ago(30), periodEnd: new Date(TODAY.getTime() + DAY),
      lines: [{ accountId: await account("4000"), amount: "800.00" }, { accountId: await account("5200"), amount: "500.00" }, { accountId: await account("5300"), amount: "50.00" }],
    });
    const { rows } = await budgetVsActual(prisma, budget.id);
    const row = (code: string) => rows.find((r) => r.code === code)!;
    expect(row("4000")).toMatchObject({ actual: "1000.00", variance: "200.00" });
    expect(row("5200")).toMatchObject({ actual: "700.00", variance: "-200.00" });
    expect(row("5300")).toMatchObject({ actual: "0.00", variance: "50.00" });
  });

  it("refuses balance sheet accounts and repeated accounts", async () => {
    const period = { name: "x", periodStart: ago(1), periodEnd: TODAY };
    await expect(createBudget(prisma, clerk, { ...period, lines: [{ accountId: await account("1010"), amount: "1" }] })).rejects.toThrow(/revenue and expense/);
    const rent = await account("5200");
    await expect(createBudget(prisma, clerk, { ...period, lines: [{ accountId: rent, amount: "1" }, { accountId: rent, amount: "2" }] })).rejects.toThrow(/once/);
  });
});

describe("configuration", () => {
  it("changing a tax rate does not change posted documents", async () => {
    const invoice = await issuedInvoice({ amount: "100.00" });
    await updateTaxRate(prisma, approver, "VAT16", { rate: "0.2000" });
    expect((await linesOf(invoice.journalEntryId))["2100"].credit).toBe("16.00");
    expect((await prisma.invoice.findUniqueOrThrow({ where: { id: invoice.id } })).tax.toFixed(2)).toBe("16.00");
  });

  it("keeps exactly one default tax rate", async () => {
    await createTaxRate(prisma, approver, { code: "VAT8", name: "VAT 8%", rate: "0.08", isDefault: true });
    expect((await prisma.taxRate.findMany({ where: { isDefault: true } })).map((t) => t.code)).toEqual(["VAT8"]);
    await expect(updateTaxRate(prisma, approver, "VAT8", { active: false })).rejects.toThrow(/another default/);
    await expect(updateTaxRate(prisma, approver, "VAT8", { isDefault: false })).rejects.toThrow(/another rate/);
    await expect(createTaxRate(prisma, approver, { code: "VAT8", name: "x", rate: "0.1" })).rejects.toThrow(/already in use/);
  });

  it("protects system accounts and accounts with a balance", async () => {
    await expect(updateAccount(prisma, clerk, await account("1100"), { active: false })).rejects.toThrow(/system account/);
    const bank = await account("1010");
    const draft = await createDraftJournal(prisma, clerk, { date: TODAY, description: "x", lines: [{ accountId: bank, debit: "5.00", credit: "0" }, { accountId: await account("3000"), debit: "0", credit: "5.00" }] });
    await postDraftJournal(prisma, clerk, draft.id);
    await expect(updateAccount(prisma, clerk, bank, { active: false })).rejects.toThrow(/has a balance|with a balance/);
    await expect(createAccount(prisma, clerk, { code: "1010", name: "Dup", type: "ASSET" })).rejects.toThrow(/already in use/);
    await expect(createAccount(prisma, clerk, { code: "9000", name: "Bad", type: "EXPENSE", isCash: true })).rejects.toThrow(/asset/);
  });
});

describe("bank reconciliation", () => {
  it("parses dates, thousands, quotes and headers, and names bad rows", () => {
    const { rows, errors } = parseStatementCsv('Date,Details,Amount,Ref\n2026-11-30,"Client, paying","1,160.00",R1\n30/11/2026,Charge,-50,\n\n2026-13-01,Bad,1\n2026-11-01,Bad,abc\n2026-11-01,,1');
    expect(rows.map((r) => [r.description, r.amount])).toEqual([["Client, paying", "1160.00"], ["Charge", "-50.00"]]);
    expect(rows[1].date.toISOString().slice(0, 10)).toBe("2026-11-30");
    expect(errors).toHaveLength(3);
    expect(errors[0]).toContain("Line 5");
  });

  async function setup() {
    const invoice = await issuedInvoice({ amount: "1000.00" });
    const bank = await account("1010");
    const payment = await recordPayment(prisma, clerk, { invoiceId: invoice.id, amount: "1160.00", date: TODAY, bankAccountId: bank });
    return { bank, payment };
  }

  it("imports all or nothing, skips what it has seen, and keeps genuine repeats", async () => {
    const { bank } = await setup();
    await expect(importStatement(prisma, clerk, { accountId: bank, csv: "2026-11-30,Good,5\nnot,a,row" })).rejects.toThrow(/Nothing was imported/);
    expect(await prisma.bankStatementLine.count()).toBe(0);
    const csv = "2026-11-30,Charge,-5.00\n2026-11-30,Charge,-5.00\n2026-11-30,In,100.00";
    expect(await importStatement(prisma, clerk, { accountId: bank, csv })).toEqual({ imported: 3, skipped: 0 });
    expect(await importStatement(prisma, clerk, { accountId: bank, csv })).toEqual({ imported: 0, skipped: 3 });
    await expect(importStatement(prisma, clerk, { accountId: await account("4000"), csv })).rejects.toThrow(/cash or bank/);
  });

  it("suggests same-amount journals, matches once, and unmatches", async () => {
    const { bank } = await setup();
    await importStatement(prisma, clerk, { accountId: bank, csv: `${TODAY.toISOString().slice(0, 10)},Client,1160.00\n${TODAY.toISOString().slice(0, 10)},Other,7.00` });
    let view = await reconciliation(prisma, bank);
    expect(view.bookBalance).toBe("1160.00");
    expect(view.outstandingLedgerTotal).toBe("1160.00");
    const line = view.statementLines.find((l) => l.description === "Client")!;
    const other = view.statementLines.find((l) => l.description === "Other")!;
    expect(line.candidates).toHaveLength(1);
    expect(other.candidates).toHaveLength(0);

    await expect(matchStatementLine(prisma, clerk, { statementLineId: other.id, journalLineId: line.candidates[0].id })).rejects.toThrow(/must be equal/);
    await matchStatementLine(prisma, clerk, { statementLineId: line.id, journalLineId: line.candidates[0].id });
    await expect(matchStatementLine(prisma, clerk, { statementLineId: line.id, journalLineId: line.candidates[0].id })).rejects.toThrow(/already matched/);
    view = await reconciliation(prisma, bank);
    expect(view.matchedCount).toBe(1);
    expect(view.outstandingLedgerTotal).toBe("0.00");
    expect(view.unmatchedStatementTotal).toBe("7.00");

    const match = await prisma.bankMatch.findFirstOrThrow();
    await unmatchStatementLine(prisma, clerk, match.id);
    expect((await reconciliation(prisma, bank)).matchedCount).toBe(0);
  });

  it("blocks reversing a matched payment, and hides reversed journals from matching", async () => {
    const { bank, payment } = await setup();
    await importStatement(prisma, clerk, { accountId: bank, csv: `${TODAY.toISOString().slice(0, 10)},Client,1160.00` });
    const [line] = (await reconciliation(prisma, bank)).statementLines;
    await matchStatementLine(prisma, clerk, { statementLineId: line.id, journalLineId: line.candidates[0].id });
    await expect(reversePayment(prisma, clerk, payment.id, { reason: "x" })).rejects.toThrow(/Unmatch it first/);
    await unmatchStatementLine(prisma, clerk, (await prisma.bankMatch.findFirstOrThrow()).id);
    const journalLineId = line.candidates[0].id;
    await reversePayment(prisma, clerk, payment.id, { reason: "x" });
    const view = await reconciliation(prisma, bank);
    expect(view.outstanding).toEqual([]);
    expect(view.statementLines[0].candidates).toEqual([]);
    await expect(matchStatementLine(prisma, clerk, { statementLineId: line.id, journalLineId })).rejects.toThrow(/reversed/);
  });
});

describe("audit", () => {
  it("records who posted what, with the document it came from", async () => {
    const invoice = await issuedInvoice({ amount: "10" });
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "journal.post", entityId: invoice.journalEntryId! } });
    expect(log.actorId).toBe(approver.id);
    expect(log.meta).toMatchObject({ sourceType: "INVOICE", sourceId: invoice.id });
    expect((await prisma.journalEntry.findUniqueOrThrow({ where: { id: invoice.journalEntryId! } })).postedById).toBe(approver.id);
  });
});
