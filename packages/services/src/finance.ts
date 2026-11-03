import type Decimal from "decimal.js";
import { Prisma, type AccountType, type CashFlowCategory, type PrismaClient } from "@prisma/client";
import { invoiceTotals } from "./accounting";
import { requestApproval } from "./approvals";
import { audit } from "./audit";
import { companyKey } from "./crm";
import { badRequest, conflict, notFound } from "./errors";
import { credit, dec, debit, invoiceBaseAmounts, postEntry, rateFor, reverseEntry, systemAccountId, toBase, type LedgerLine } from "./ledger";
import { formatMoney } from "./money";
import { nextDocumentNumber } from "./numbering";
import { DEFAULT_CURRENCY } from "./reference-data";
import type { AuthUser } from "./rbac";
import { escapeLike } from "./search";

type Tx = Prisma.TransactionClient;

// ---- Chart of accounts -----------------------------------------------------------------------------------------

export function listAccounts(db: PrismaClient, input: { activeOnly?: boolean } = {}) {
  return db.account.findMany({ where: input.activeOnly ? { active: true } : {}, orderBy: { code: "asc" } });
}

export async function createAccount(db: PrismaClient, actor: AuthUser, input: { code: string; name: string; type: AccountType; isCash?: boolean; cashFlowCategory?: CashFlowCategory }) {
  if (input.isCash && input.type !== "ASSET") throw badRequest("Only an asset account can be a cash or bank account");
  if (await db.account.findUnique({ where: { code: input.code } })) throw conflict(`Account code ${input.code} is already in use`);
  return db.$transaction(async (tx) => {
    const created = await tx.account.create({ data: input });
    await audit(tx, { actorId: actor.id, action: "account.create", entity: "Account", entityId: created.id, meta: { code: input.code } });
    return created;
  });
}

async function accountBalance(db: PrismaClient, accountId: string) {
  const sum = await db.journalLine.aggregate({ where: { accountId, entry: { status: "POSTED" } }, _sum: { debit: true, credit: true } });
  return dec(sum._sum.debit ?? 0).minus(sum._sum.credit?.toString() ?? 0);
}

/** An account's type and code stay fixed: changing them would silently restate every report. */
export async function updateAccount(db: PrismaClient, actor: AuthUser, id: string, input: { name?: string; active?: boolean; cashFlowCategory?: CashFlowCategory }) {
  const account = await db.account.findUnique({ where: { id } });
  if (!account) throw notFound("Account not found");
  if (input.active === false) {
    if (account.systemKey) throw conflict("A system account cannot be deactivated");
    if (!(await accountBalance(db, id)).isZero()) throw conflict("An account with a balance cannot be deactivated");
  }
  return db.$transaction(async (tx) => {
    const updated = await tx.account.update({ where: { id }, data: input });
    await audit(tx, { actorId: actor.id, action: "account.update", entity: "Account", entityId: id, meta: { fields: Object.keys(input) } });
    return updated;
  });
}

// ---- Settings, tax and exchange rates --------------------------------------------------------------------------

const PAYMENT_TERMS_KEY = "paymentTermsDays";
const DEFAULT_PAYMENT_TERMS_DAYS = 30;

export async function paymentTermsDays(db: Pick<PrismaClient, "companySetting">) {
  const setting = await db.companySetting.findUnique({ where: { key: PAYMENT_TERMS_KEY } });
  return setting ? Number.parseInt(setting.value, 10) : DEFAULT_PAYMENT_TERMS_DAYS;
}

export async function setPaymentTermsDays(db: PrismaClient, actor: AuthUser, days: number) {
  await db.$transaction(async (tx) => {
    await tx.companySetting.upsert({ where: { key: PAYMENT_TERMS_KEY }, update: { value: String(days) }, create: { key: PAYMENT_TERMS_KEY, value: String(days) } });
    await audit(tx, { actorId: actor.id, action: "setting.update", entity: "CompanySetting", entityId: null, meta: { key: PAYMENT_TERMS_KEY, value: days } });
  });
}

export function listTaxRates(db: PrismaClient) {
  return db.taxRate.findMany({ orderBy: [{ isDefault: "desc" }, { code: "asc" }] });
}

export async function createTaxRate(db: PrismaClient, actor: AuthUser, input: { code: string; name: string; rate: string; isDefault?: boolean }) {
  if (await db.taxRate.findUnique({ where: { code: input.code } })) throw conflict(`Tax code ${input.code} is already in use`);
  return db.$transaction(async (tx) => {
    if (input.isDefault) await tx.taxRate.updateMany({ where: { isDefault: true }, data: { isDefault: false } });
    const created = await tx.taxRate.create({ data: input });
    await audit(tx, { actorId: actor.id, action: "tax_rate.create", entity: "TaxRate", entityId: null, meta: { code: input.code, rate: input.rate } });
    return created;
  });
}

/** Documents keep the rate they were created with, so changing a rate only affects new documents. */
export async function updateTaxRate(db: PrismaClient, actor: AuthUser, code: string, input: { name?: string; rate?: string; isDefault?: boolean; active?: boolean }) {
  const existing = await db.taxRate.findUnique({ where: { code } });
  if (!existing) throw notFound("Tax rate not found");
  if (input.active === false && (existing.isDefault || input.isDefault)) throw conflict("Choose another default before deactivating this rate");
  if (input.isDefault === false && existing.isDefault) throw conflict("Make another rate the default instead");
  return db.$transaction(async (tx) => {
    if (input.isDefault) await tx.taxRate.updateMany({ where: { isDefault: true, code: { not: code } }, data: { isDefault: false } });
    const updated = await tx.taxRate.update({ where: { code }, data: input });
    await audit(tx, { actorId: actor.id, action: "tax_rate.update", entity: "TaxRate", entityId: null, meta: { code, ...input } });
    return updated;
  });
}

export function listExchangeRates(db: PrismaClient) {
  return db.exchangeRate.findMany({ orderBy: [{ effectiveDate: "desc" }, { currency: "asc" }], take: 100 });
}

/** Entered by a person: no rate provider is configured. Posted documents keep the rate they used. */
export async function setExchangeRate(db: PrismaClient, actor: AuthUser, input: { currency: string; effectiveDate: Date; rate: string }) {
  if (input.currency === DEFAULT_CURRENCY) throw badRequest(`${DEFAULT_CURRENCY} is the base currency and has no rate`);
  if (dec(input.rate).lte(0)) throw badRequest("The rate must be above zero");
  if (!await db.currency.findUnique({ where: { code: input.currency } })) throw badRequest("Unknown currency");
  return db.$transaction(async (tx) => {
    const saved = await tx.exchangeRate.upsert({
      where: { currency_effectiveDate: { currency: input.currency, effectiveDate: input.effectiveDate } },
      update: { rate: input.rate, createdById: actor.id },
      create: { ...input, createdById: actor.id },
    });
    await audit(tx, { actorId: actor.id, action: "exchange_rate.set", entity: "ExchangeRate", entityId: saved.id, meta: { currency: input.currency, rate: input.rate } });
    return saved;
  });
}

// ---- Invoices --------------------------------------------------------------------------------------------------

export type InvoiceLineInput = { description: string; quantity: string; unitPrice: string; discount?: string; taxCode: string };

async function priceLines(db: Pick<PrismaClient, "taxRate">, items: InvoiceLineInput[]) {
  const codes = [...new Set(items.map((item) => item.taxCode))];
  const rates = await db.taxRate.findMany({ where: { code: { in: codes }, active: true } });
  if (rates.length !== codes.length) throw badRequest("Unknown or inactive tax rate");
  const rateOf = new Map(rates.map((rate) => [rate.code, rate.rate.toString()]));
  const lines = items.map((item, position) => ({
    description: item.description, quantity: item.quantity, unitPrice: item.unitPrice, discount: item.discount ?? "0", taxRate: rateOf.get(item.taxCode)!, position,
  }));
  return { lines, totals: invoiceTotals(lines) };
}

const paidSum = (payments: { amount: { toString(): string }; reversedAt: Date | null }[]) =>
  payments.filter((payment) => !payment.reversedAt).reduce((sum, payment) => sum.plus(payment.amount.toString()), dec(0));

export async function listInvoices(db: PrismaClient, input: { q?: string; status?: Prisma.EnumInvoiceStatusFilter["equals"]; page?: number }) {
  const pageSize = 50;
  const page = Math.max(1, input.page ?? 1);
  const contains = input.q ? escapeLike(input.q) : undefined;
  const where: Prisma.InvoiceWhereInput = {
    ...(input.status ? { status: input.status } : {}),
    ...(contains ? { OR: [{ number: { contains, mode: "insensitive" } }, { organisation: { name: { contains, mode: "insensitive" } } }] } : {}),
  };
  const [rows, total] = await Promise.all([
    db.invoice.findMany({
      where, orderBy: { createdAt: "desc" }, take: pageSize, skip: (page - 1) * pageSize,
      include: { organisation: { select: { id: true, name: true } }, payments: { select: { amount: true, reversedAt: true } } },
    }),
    db.invoice.count({ where }),
  ]);
  const items = rows.map(({ payments, ...row }) => {
    const paid = paidSum(payments);
    return { ...row, paid: paid.toFixed(2), balance: dec(row.total).minus(paid).toFixed(2) };
  });
  return { items, total, page, pageSize };
}

export async function getInvoice(db: PrismaClient, id: string) {
  const invoice = await db.invoice.findUnique({
    where: { id },
    include: {
      organisation: { select: { id: true, name: true } },
      opportunity: { select: { id: true, title: true } },
      items: { orderBy: { position: "asc" } },
      payments: { orderBy: { date: "desc" }, include: { bankAccount: { select: { code: true, name: true } } } },
    },
  });
  if (!invoice) throw notFound("Invoice not found");
  const paid = paidSum(invoice.payments);
  return { ...invoice, paid: paid.toFixed(2), balance: dec(invoice.total).minus(paid).toFixed(2) };
}

export async function createInvoice(db: PrismaClient, actor: AuthUser, input: { organisationId: string; projectId?: string | null; currency?: string; dueAt?: Date | null; items: InvoiceLineInput[] }) {
  if (!await db.organisation.findFirst({ where: { id: input.organisationId, archivedAt: null }, select: { id: true } })) throw badRequest("That organisation does not exist or is archived");
  const { lines, totals } = await priceLines(db, input.items);
  return db.$transaction(async (tx) => {
    const number = await nextDocumentNumber(tx, "INV");
    const created = await tx.invoice.create({
      data: {
        number, organisationId: input.organisationId, projectId: input.projectId, currency: input.currency ?? DEFAULT_CURRENCY, dueAt: input.dueAt, createdById: actor.id,
        subtotal: totals.subtotal.toFixed(2), tax: totals.tax.toFixed(2), total: totals.total.toFixed(2), items: { create: lines },
      },
    });
    await audit(tx, { actorId: actor.id, action: "invoice.create", entity: "Invoice", entityId: created.id, meta: { number } });
    return created;
  });
}

export async function updateDraftInvoice(db: PrismaClient, actor: AuthUser, id: string, input: { dueAt?: Date | null; items: InvoiceLineInput[] }) {
  const { lines, totals } = await priceLines(db, input.items);
  return db.$transaction(async (tx) => {
    const updated = await tx.invoice.updateMany({
      where: { id, status: "DRAFT" },
      data: { dueAt: input.dueAt, subtotal: totals.subtotal.toFixed(2), tax: totals.tax.toFixed(2), total: totals.total.toFixed(2) },
    });
    if (updated.count !== 1) throw conflict("Only a draft invoice can be edited");
    await tx.invoiceItem.deleteMany({ where: { invoiceId: id } });
    await tx.invoiceItem.createMany({ data: lines.map((line) => ({ ...line, invoiceId: id })) });
    await audit(tx, { actorId: actor.id, action: "invoice.update", entity: "Invoice", entityId: id });
    return tx.invoice.findUniqueOrThrow({ where: { id } });
  });
}

/** Serialises everything that changes an invoice's balance or status. */
async function lockInvoice(tx: Tx, id: string) {
  await tx.$queryRaw`SELECT "id" FROM "Invoice" WHERE "id" = ${id}::uuid FOR UPDATE`;
  const invoice = await tx.invoice.findUnique({ where: { id }, include: { payments: true } });
  if (!invoice) throw notFound("Invoice not found");
  return invoice;
}

/** The number stays used, so the sequence has no gaps. An issued invoice is reversed in the ledger, never edited. */
export async function voidInvoice(db: PrismaClient, actor: AuthUser, id: string, input: { reason: string; date?: Date }) {
  await db.$transaction(async (tx) => {
    const invoice = await lockInvoice(tx, id);
    if (invoice.status === "VOID") throw conflict("This invoice is already void");
    if (invoice.status === "PENDING_APPROVAL") throw conflict("Decide the pending approval before voiding this invoice");
    if (paidSum(invoice.payments).gt(0)) throw conflict("Reverse this invoice's payments before voiding it");
    if (invoice.journalEntryId) await reverseEntry(tx, invoice.journalEntryId, { date: input.date ?? new Date(), reason: input.reason, actorId: actor.id });
    await tx.invoice.update({ where: { id }, data: { status: "VOID", voidedAt: new Date(), voidReason: input.reason } });
    await audit(tx, { actorId: actor.id, action: "invoice.void", entity: "Invoice", entityId: id, meta: { number: invoice.number, reason: input.reason } });
  });
}

// ---- Payments --------------------------------------------------------------------------------------------------

async function requireCashAccount(tx: Tx, id: string) {
  const account = await tx.account.findUnique({ where: { id } });
  if (!account || !account.isCash || !account.active) throw badRequest("Choose an active cash or bank account");
  return account;
}

/** Books the difference between the rate a document was raised at and the rate it settled at. */
async function exchangeDifference(tx: Tx, cashBase: Decimal, documentBase: Decimal, isReceipt: boolean): Promise<LedgerLine[]> {
  const gain = isReceipt ? cashBase.minus(documentBase) : documentBase.minus(cashBase);
  if (gain.isZero()) return [];
  const fx = await systemAccountId(tx, "FX");
  return [gain.gt(0) ? credit(fx, gain, "Exchange gain") : debit(fx, gain.abs(), "Exchange loss")];
}

export async function recordPayment(db: PrismaClient, actor: AuthUser | null, input: {
  invoiceId: string; amount: string; date: Date; bankAccountId: string; provider?: string; providerRef?: string | null; notes?: string | null;
}) {
  const amount = dec(input.amount);
  if (amount.lte(0)) throw badRequest("The amount must be above zero");
  const provider = input.provider ?? "MANUAL";
  try {
    return await db.$transaction(async (tx) => {
      const invoice = await lockInvoice(tx, input.invoiceId);
      if (invoice.status !== "ISSUED" && invoice.status !== "PARTIALLY_PAID") throw conflict("Only an issued invoice can receive a payment");
      if (invoice.issuedAt && input.date < new Date(invoice.issuedAt.toISOString().slice(0, 10))) throw badRequest("A payment cannot be dated before the invoice was issued");
      const remaining = dec(invoice.total).minus(paidSum(invoice.payments));
      if (amount.gt(remaining)) throw conflict(`This is more than the ${formatMoney(remaining.toFixed(2), invoice.currency)} still owed`);
      await requireCashAccount(tx, input.bankAccountId);
      if (!invoice.exchangeRate) throw conflict("This invoice has no ledger entry yet. Run the invoice journal backfill");

      const rate = await rateFor(tx, invoice.currency, input.date);
      const settlesInFull = amount.eq(remaining);
      const raisedBase = invoiceBaseAmounts(invoice, invoice.exchangeRate).receivable;
      const clearedBefore = invoice.payments.filter((payment) => !payment.reversedAt).reduce((sum, payment) => sum.plus(payment.receivableBase.toString()), dec(0));
      // The last payment clears whatever is left, so rounding never strands cents on the receivable.
      const receivableBase = settlesInFull ? raisedBase.minus(clearedBefore) : toBase(amount, invoice.exchangeRate);
      const cashBase = toBase(amount, rate);

      const paymentId = crypto.randomUUID();
      const entry = await postEntry(tx, {
        date: input.date, description: `Payment for invoice ${invoice.number}`, actorId: actor?.id,
        sourceType: "PAYMENT", sourceId: paymentId, currency: invoice.currency, exchangeRate: rate,
        lines: [
          debit(input.bankAccountId, cashBase),
          credit(await systemAccountId(tx, "AR"), receivableBase),
          ...await exchangeDifference(tx, cashBase, receivableBase, true),
        ],
      });
      const payment = await tx.payment.create({
        data: {
          id: paymentId, invoiceId: invoice.id, provider, providerRef: input.providerRef?.trim() || await nextDocumentNumber(tx, "PAY", input.date), amount: amount.toFixed(2), date: input.date,
          exchangeRate: rate.toString(), receivableBase: receivableBase.toFixed(2), bankAccountId: input.bankAccountId, journalEntryId: entry.id, notes: input.notes, createdById: actor?.id,
        },
      });
      await tx.invoice.update({ where: { id: invoice.id }, data: { status: settlesInFull ? "PAID" : "PARTIALLY_PAID" } });
      await audit(tx, { actorId: actor?.id, action: "payment.record", entity: "Payment", entityId: payment.id, meta: { invoice: invoice.number, amount: amount.toFixed(2), provider } });
      return payment;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw conflict("A payment with this reference already exists");
    throw error;
  }
}

export async function reversePayment(db: PrismaClient, actor: AuthUser, id: string, input: { reason: string; date?: Date }) {
  const found = await db.payment.findUnique({ where: { id }, select: { invoiceId: true } });
  if (!found) throw notFound("Payment not found");
  await db.$transaction(async (tx) => {
    const invoice = await lockInvoice(tx, found.invoiceId);
    const payment = invoice.payments.find((row) => row.id === id)!;
    if (payment.reversedAt) throw conflict("This payment is already reversed");
    if (!payment.journalEntryId) throw conflict("This payment has no ledger entry");
    await reverseEntry(tx, payment.journalEntryId, { date: input.date ?? new Date(), reason: input.reason, actorId: actor.id });
    await tx.payment.update({ where: { id }, data: { reversedAt: new Date(), reversalReason: input.reason } });
    const stillPaid = paidSum(invoice.payments.filter((row) => row.id !== id));
    await tx.invoice.update({ where: { id: invoice.id }, data: { status: stillPaid.gt(0) ? "PARTIALLY_PAID" : "ISSUED" } });
    await audit(tx, { actorId: actor.id, action: "payment.reverse", entity: "Payment", entityId: id, meta: { invoice: invoice.number, reason: input.reason } });
  });
}

export function listPayments(db: PrismaClient) {
  return db.payment.findMany({
    orderBy: { date: "desc" }, take: 200,
    include: { invoice: { select: { id: true, number: true, currency: true, organisation: { select: { name: true } } } }, bankAccount: { select: { code: true, name: true } } },
  });
}

// ---- Vendors ---------------------------------------------------------------------------------------------------

type VendorInput = { name: string; email?: string | null; phone?: string | null; taxPin?: string | null; notes?: string | null };

export function listVendors(db: PrismaClient) {
  return db.vendor.findMany({ where: { archivedAt: null }, orderBy: { name: "asc" }, take: 500, include: { _count: { select: { expenses: true } } } });
}

export async function createVendor(db: PrismaClient, actor: AuthUser, input: VendorInput) {
  const nameKey = companyKey(input.name);
  if (await db.vendor.findFirst({ where: { nameKey, archivedAt: null }, select: { id: true } })) throw conflict("A vendor with this name already exists");
  return db.$transaction(async (tx) => {
    const created = await tx.vendor.create({ data: { ...input, nameKey } });
    await audit(tx, { actorId: actor.id, action: "vendor.create", entity: "Vendor", entityId: created.id });
    return created;
  });
}

export async function updateVendor(db: PrismaClient, actor: AuthUser, id: string, input: Partial<VendorInput>) {
  if (!await db.vendor.findFirst({ where: { id, archivedAt: null }, select: { id: true } })) throw notFound("Vendor not found");
  return db.$transaction(async (tx) => {
    const updated = await tx.vendor.update({ where: { id }, data: { ...input, ...(input.name ? { nameKey: companyKey(input.name) } : {}) } });
    await audit(tx, { actorId: actor.id, action: "vendor.update", entity: "Vendor", entityId: id, meta: { fields: Object.keys(input) } });
    return updated;
  });
}

export async function archiveVendor(db: PrismaClient, actor: AuthUser, id: string) {
  await db.$transaction(async (tx) => {
    const archived = await tx.vendor.updateMany({ where: { id, archivedAt: null }, data: { archivedAt: new Date() } });
    if (archived.count !== 1) throw notFound("Vendor not found");
    await audit(tx, { actorId: actor.id, action: "vendor.archive", entity: "Vendor", entityId: id });
  });
}

// ---- Expenses --------------------------------------------------------------------------------------------------

export function listExpenses(db: PrismaClient) {
  return db.expense.findMany({
    orderBy: [{ date: "desc" }, { number: "desc" }], take: 200,
    include: { vendor: { select: { name: true } }, account: { select: { code: true, name: true } }, paidFrom: { select: { code: true, name: true } } },
  });
}

/** Posts on creation. Amounts exclude tax. Paid from a bank account it credits the bank, otherwise accounts payable. */
export async function createExpense(db: PrismaClient, actor: AuthUser, input: {
  vendorId?: string | null; accountId: string; date: Date; description: string; amount: string; currency?: string; taxCode: string; paidFromAccountId?: string | null; projectId?: string | null; campaignId?: string | null;
}) {
  const net = dec(input.amount);
  if (net.lte(0)) throw badRequest("The amount must be above zero");
  const currency = input.currency ?? DEFAULT_CURRENCY;
  return db.$transaction(async (tx) => {
    const account = await tx.account.findUnique({ where: { id: input.accountId } });
    if (!account || !account.active || !["EXPENSE", "ASSET"].includes(account.type) || account.isCash) throw badRequest("Choose an active expense or asset account");
    if (input.vendorId && !await tx.vendor.findFirst({ where: { id: input.vendorId, archivedAt: null }, select: { id: true } })) throw badRequest("That vendor does not exist");
    const taxRate = await tx.taxRate.findFirst({ where: { code: input.taxCode, active: true } });
    if (!taxRate) throw badRequest("Unknown or inactive tax rate");
    if (input.paidFromAccountId) await requireCashAccount(tx, input.paidFromAccountId);

    const totals = invoiceTotals([{ quantity: "1", unitPrice: net.toFixed(2), taxRate: taxRate.rate.toString() }]);
    const rate = await rateFor(tx, currency, input.date);
    const netBase = toBase(totals.subtotal, rate);
    const taxBase = toBase(totals.tax, rate);
    const payableBase = netBase.plus(taxBase);
    const number = await nextDocumentNumber(tx, "EXP", input.date);
    const expenseId = crypto.randomUUID();
    const entry = await postEntry(tx, {
      date: input.date, description: `Expense ${number}: ${input.description}`, actorId: actor.id, sourceType: "EXPENSE", sourceId: expenseId, currency, exchangeRate: rate,
      lines: [
        debit(input.accountId, netBase),
        debit(await systemAccountId(tx, "VAT_INPUT"), taxBase),
        credit(input.paidFromAccountId ?? await systemAccountId(tx, "AP"), payableBase),
      ],
    });
    const expense = await tx.expense.create({
      data: {
        id: expenseId, number, vendorId: input.vendorId, projectId: input.projectId, campaignId: input.campaignId, accountId: input.accountId, date: input.date, description: input.description, currency, exchangeRate: rate.toString(), taxCode: input.taxCode,
        netAmount: totals.subtotal.toFixed(2), taxAmount: totals.tax.toFixed(2), totalAmount: totals.total.toFixed(2), payableBase: payableBase.toFixed(2),
        status: input.paidFromAccountId ? "PAID" : "UNPAID", paidFromAccountId: input.paidFromAccountId, paidAt: input.paidFromAccountId ? input.date : null, journalEntryId: entry.id, createdById: actor.id,
      },
    });
    await audit(tx, { actorId: actor.id, action: "expense.create", entity: "Expense", entityId: expense.id, meta: { number, total: totals.total.toFixed(2), currency } });
    return expense;
  });
}

export async function payExpense(db: PrismaClient, actor: AuthUser, id: string, input: { date: Date; paidFromAccountId: string }) {
  return db.$transaction(async (tx) => {
    const expense = await tx.expense.findUnique({ where: { id } });
    if (!expense) throw notFound("Expense not found");
    await requireCashAccount(tx, input.paidFromAccountId);
    const claimed = await tx.expense.updateMany({ where: { id, status: "UNPAID" }, data: { status: "PAID", paidFromAccountId: input.paidFromAccountId, paidAt: input.date } });
    if (claimed.count !== 1) throw conflict("Only an unpaid expense can be paid");
    const rate = await rateFor(tx, expense.currency, input.date);
    const cashBase = toBase(expense.totalAmount, rate);
    const payable = dec(expense.payableBase);
    const entry = await postEntry(tx, {
      date: input.date, description: `Payment of expense ${expense.number}`, actorId: actor.id, sourceType: "EXPENSE", sourceId: id, currency: expense.currency, exchangeRate: rate,
      lines: [debit(await systemAccountId(tx, "AP"), payable), credit(input.paidFromAccountId, cashBase), ...await exchangeDifference(tx, cashBase, payable, false)],
    });
    await audit(tx, { actorId: actor.id, action: "expense.pay", entity: "Expense", entityId: id, meta: { number: expense.number } });
    return tx.expense.update({ where: { id }, data: { paymentJournalId: entry.id } });
  });
}

export async function voidExpense(db: PrismaClient, actor: AuthUser, id: string, input: { reason: string; date?: Date }) {
  await db.$transaction(async (tx) => {
    const expense = await tx.expense.findUnique({ where: { id } });
    if (!expense) throw notFound("Expense not found");
    const claimed = await tx.expense.updateMany({ where: { id, status: { not: "VOID" } }, data: { status: "VOID", voidedAt: new Date(), voidReason: input.reason } });
    if (claimed.count !== 1) throw conflict("This expense is already void");
    const date = input.date ?? new Date();
    if (expense.paymentJournalId) await reverseEntry(tx, expense.paymentJournalId, { date, reason: input.reason, actorId: actor.id });
    await reverseEntry(tx, expense.journalEntryId, { date, reason: input.reason, actorId: actor.id });
    await audit(tx, { actorId: actor.id, action: "expense.void", entity: "Expense", entityId: id, meta: { number: expense.number, reason: input.reason } });
  });
}

// ---- Budgets ---------------------------------------------------------------------------------------------------

export function listBudgets(db: PrismaClient) {
  return db.budget.findMany({ orderBy: { periodStart: "desc" }, take: 50, include: { _count: { select: { lines: true } } } });
}

export async function createBudget(db: PrismaClient, actor: AuthUser, input: { name: string; periodStart: Date; periodEnd: Date; lines: { accountId: string; amount: string }[] }) {
  if (input.periodEnd < input.periodStart) throw badRequest("The period must end after it starts");
  const ids = input.lines.map((line) => line.accountId);
  if (new Set(ids).size !== ids.length) throw badRequest("Each account can appear once in a budget");
  const accounts = await db.account.findMany({ where: { id: { in: ids }, type: { in: ["REVENUE", "EXPENSE"] } }, select: { id: true } });
  if (accounts.length !== ids.length) throw badRequest("Budgets cover revenue and expense accounts only");
  return db.$transaction(async (tx) => {
    const created = await tx.budget.create({
      data: { name: input.name, periodStart: input.periodStart, periodEnd: input.periodEnd, createdById: actor.id, lines: { create: input.lines } },
    });
    await audit(tx, { actorId: actor.id, action: "budget.create", entity: "Budget", entityId: created.id });
    return created;
  });
}

export async function deleteBudget(db: PrismaClient, actor: AuthUser, id: string) {
  await db.$transaction(async (tx) => {
    const deleted = await tx.budget.deleteMany({ where: { id } });
    if (deleted.count !== 1) throw notFound("Budget not found");
    await audit(tx, { actorId: actor.id, action: "budget.delete", entity: "Budget", entityId: id });
  });
}

// ---- Approval step ---------------------------------------------------------------------------------------------

/** Sends a draft invoice for approval. */
export async function submitInvoice(db: PrismaClient, actor: AuthUser, invoiceId: string) {
  const invoice = await db.invoice.findUnique({ where: { id: invoiceId }, include: { organisation: { select: { name: true } } } });
  if (!invoice) throw notFound("Invoice not found");
  if (dec(invoice.total).lte(0)) throw conflict("An invoice must have a total above zero");
  await db.$transaction(async (tx) => {
    const moved = await tx.invoice.updateMany({ where: { id: invoiceId, status: "DRAFT" }, data: { status: "PENDING_APPROVAL" } });
    if (moved.count !== 1) throw conflict("Only a draft invoice can be submitted for approval");
    await requestApproval(tx, {
      action: "invoice.issue", entityType: "Invoice", entityId: invoiceId, requestedBy: actor.id,
      summary: `Issue invoice ${invoice.number} to ${invoice.organisation.name} for ${formatMoney(invoice.total.toFixed(2), invoice.currency)}.`,
      payload: { number: invoice.number, total: invoice.total.toFixed(2), currency: invoice.currency, organisation: invoice.organisation.name },
    });
    await audit(tx, { actorId: actor.id, action: "invoice.submit", entity: "Invoice", entityId: invoiceId });
  });
}
