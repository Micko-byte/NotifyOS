import Decimal from "decimal.js";
import type { Prisma, PrismaClient } from "@prisma/client";
import { AccountingError, assertPeriodOpen, buildReversal, validateJournal, type JournalLine } from "./accounting";
import { audit } from "./audit";
import { badRequest, conflict, notFound } from "./errors";
import { nextDocumentNumber } from "./numbering";
import { DEFAULT_CURRENCY } from "./reference-data";
import type { AuthUser } from "./rbac";

type Tx = Prisma.TransactionClient;

export type LedgerLine = JournalLine & { memo?: string | null };

export const dec = (value: { toString(): string } | string | number) => new Decimal(value.toString());
export const toBase = (amount: { toString(): string }, rate: { toString(): string }) => dec(amount).mul(rate.toString()).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
export const debit = (accountId: string, amount: Decimal, memo?: string | null): LedgerLine => ({ accountId, debit: amount.toFixed(2), credit: "0", memo });
export const credit = (accountId: string, amount: Decimal, memo?: string | null): LedgerLine => ({ accountId, debit: "0", credit: amount.toFixed(2), memo });

export function monthOf(date: Date) {
  const start = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  const end = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0, 23, 59, 59, 999));
  return { start, end };
}

async function periodFor(tx: Tx, date: Date) {
  const { start, end } = monthOf(date);
  return tx.accountingPeriod.upsert({ where: { startsAt: start }, update: {}, create: { startsAt: start, endsAt: end } });
}

/**
 * Returns the open period for a date, creating the month the first time it is used. The shared row lock is held until
 * the caller commits, so locking a period waits for postings in progress and a posting cannot slip in after a lock.
 */
async function openPeriodFor(tx: Tx, date: Date) {
  const period = await periodFor(tx, date);
  const rows = await tx.$queryRaw<{ status: "OPEN" | "LOCKED" }[]>`SELECT "status" FROM "AccountingPeriod" WHERE "id" = ${period.id}::uuid FOR SHARE`;
  assertPeriodOpen({ status: rows[0].status, start: period.startsAt, end: period.endsAt }, date);
  return period;
}

export async function systemAccountId(tx: Tx, key: string) {
  const account = await tx.account.findUnique({ where: { systemKey: key }, select: { id: true, active: true } });
  if (!account) throw conflict(`The chart of accounts is missing the ${key} system account. Run the seed.`);
  return account.id;
}

/** KES per one unit: the newest rate on or before the date. There is no fallback, because a guessed rate misstates the books. */
export async function rateFor(tx: Tx | PrismaClient, currency: string, date: Date) {
  if (currency === DEFAULT_CURRENCY) return dec(1);
  const rate = await tx.exchangeRate.findFirst({ where: { currency, effectiveDate: { lte: date } }, orderBy: { effectiveDate: "desc" } });
  if (!rate) throw conflict(`No ${currency} exchange rate exists on or before ${date.toISOString().slice(0, 10)}. Add one in Finance settings.`);
  return dec(rate.rate);
}

async function assertAccountsUsable(tx: Tx, lines: LedgerLine[], allowInactive = false) {
  const ids = [...new Set(lines.map((line) => line.accountId))];
  const accounts = await tx.account.findMany({ where: { id: { in: ids } }, select: { id: true, active: true, code: true } });
  if (accounts.length !== ids.length) throw badRequest("A journal line uses an account that does not exist");
  const inactive = accounts.find((account) => !account.active);
  if (inactive && !allowInactive) throw badRequest(`Account ${inactive.code} is inactive`);
}

function assertOneSided(lines: LedgerLine[]) {
  for (const line of lines) {
    if (dec(line.debit).gt(0) === dec(line.credit).gt(0)) throw new AccountingError("Each line must have exactly one of debit or credit");
  }
}

/** The single way anything reaches the ledger. Runs in the caller's transaction, so the document and journal commit together. */
export async function postEntry(tx: Tx, input: {
  date: Date; description: string; lines: LedgerLine[]; actorId?: string | null;
  sourceType: string; sourceId?: string | null; currency?: string; exchangeRate?: { toString(): string };
  reversesId?: string; reversalReason?: string | null; allowInactive?: boolean;
}) {
  const lines = input.lines.filter((line) => dec(line.debit).gt(0) || dec(line.credit).gt(0));
  validateJournal(lines);
  await assertAccountsUsable(tx, lines, input.allowInactive);
  const period = await openPeriodFor(tx, input.date);
  const reference = await nextDocumentNumber(tx, "JNL", input.date);
  const entry = await tx.journalEntry.create({
    data: {
      periodId: period.id, reference, date: input.date, description: input.description, status: "DRAFT",
      currency: input.currency ?? DEFAULT_CURRENCY, exchangeRate: (input.exchangeRate ?? 1).toString(),
      sourceType: input.sourceType, sourceId: input.sourceId, reversesId: input.reversesId, reversalReason: input.reversalReason, createdById: input.actorId,
    },
  });
  await tx.journalLine.createMany({ data: lines.map((line) => ({ entryId: entry.id, accountId: line.accountId, debit: line.debit, credit: line.credit, memo: line.memo })) });
  await tx.journalEntry.update({ where: { id: entry.id }, data: { status: "POSTED", postedAt: new Date(), postedById: input.actorId } });
  await audit(tx, { actorId: input.actorId, action: "journal.post", entity: "JournalEntry", entityId: entry.id, meta: { reference, sourceType: input.sourceType, sourceId: input.sourceId ?? null } });
  return entry;
}

/** Creates new swapped lines. The original is never touched. Bank-matched lines must be unmatched first. */
export async function reverseEntry(tx: Tx, entryId: string, input: { date: Date; reason: string; actorId?: string | null }) {
  const original = await tx.journalEntry.findUnique({ where: { id: entryId }, include: { lines: { include: { bankMatch: { select: { id: true } } } }, reversedBy: { select: { reference: true } } } });
  if (!original) throw notFound("Journal not found");
  if (original.status !== "POSTED") throw conflict("Only a posted journal can be reversed");
  if (original.reversedBy) throw conflict(`This journal is already reversed by ${original.reversedBy.reference}`);
  if (original.reversesId) throw conflict("A reversal cannot itself be reversed. Post a new journal instead");
  if (original.lines.some((line) => line.bankMatch)) throw conflict("This journal is matched to a bank statement. Unmatch it first");
  const swapped = buildReversal(original.lines.map((line) => ({ accountId: line.accountId, debit: line.debit.toString(), credit: line.credit.toString() })));
  return postEntry(tx, {
    date: input.date, description: `Reversal of ${original.reference}: ${input.reason}`, lines: swapped, actorId: input.actorId,
    sourceType: original.sourceType, sourceId: original.sourceId, currency: original.currency, exchangeRate: original.exchangeRate,
    reversesId: original.id, reversalReason: input.reason, allowInactive: true,
  });
}

// ---- Manual journals (always in the base currency) ------------------------------------------------------------

export type ManualLine = { accountId: string; debit: string; credit: string; memo?: string | null };
type ManualJournal = { date: Date; description: string; lines: ManualLine[] };

export async function createDraftJournal(db: PrismaClient, actor: AuthUser, input: ManualJournal) {
  assertOneSided(input.lines);
  return db.$transaction(async (tx) => {
    await assertAccountsUsable(tx, input.lines);
    const period = await periodFor(tx, input.date);
    const reference = await nextDocumentNumber(tx, "JNL", input.date);
    const entry = await tx.journalEntry.create({ data: { periodId: period.id, reference, date: input.date, description: input.description, createdById: actor.id } });
    await tx.journalLine.createMany({ data: input.lines.map((line) => ({ ...line, entryId: entry.id })) });
    await audit(tx, { actorId: actor.id, action: "journal.create", entity: "JournalEntry", entityId: entry.id, meta: { reference } });
    return entry;
  });
}

export async function updateDraftJournal(db: PrismaClient, actor: AuthUser, id: string, input: ManualJournal) {
  assertOneSided(input.lines);
  return db.$transaction(async (tx) => {
    const entry = await tx.journalEntry.findUnique({ where: { id } });
    if (!entry) throw notFound("Journal not found");
    if (entry.status !== "DRAFT") throw conflict("A posted journal cannot be edited. Reverse it instead");
    await assertAccountsUsable(tx, input.lines);
    const period = await periodFor(tx, input.date);
    await tx.journalLine.deleteMany({ where: { entryId: id } });
    await tx.journalLine.createMany({ data: input.lines.map((line) => ({ ...line, entryId: id })) });
    await audit(tx, { actorId: actor.id, action: "journal.update", entity: "JournalEntry", entityId: id });
    return tx.journalEntry.update({ where: { id }, data: { date: input.date, description: input.description, periodId: period.id } });
  });
}

export async function deleteDraftJournal(db: PrismaClient, actor: AuthUser, id: string) {
  await db.$transaction(async (tx) => {
    const entry = await tx.journalEntry.findUnique({ where: { id } });
    if (!entry) throw notFound("Journal not found");
    if (entry.status !== "DRAFT") throw conflict("A posted journal cannot be deleted. Reverse it instead");
    await tx.journalLine.deleteMany({ where: { entryId: id } });
    await tx.journalEntry.delete({ where: { id } });
    await audit(tx, { actorId: actor.id, action: "journal.delete", entity: "JournalEntry", entityId: id, meta: { reference: entry.reference } });
  });
}

export async function postDraftJournal(db: PrismaClient, actor: AuthUser, id: string) {
  return db.$transaction(async (tx) => {
    const entry = await tx.journalEntry.findUnique({ where: { id }, include: { lines: true } });
    if (!entry) throw notFound("Journal not found");
    if (entry.status !== "DRAFT") throw conflict("This journal is already posted");
    const lines = entry.lines.map((line) => ({ accountId: line.accountId, debit: line.debit.toString(), credit: line.credit.toString() }));
    validateJournal(lines);
    await assertAccountsUsable(tx, lines);
    await openPeriodFor(tx, entry.date);
    await audit(tx, { actorId: actor.id, action: "journal.post", entity: "JournalEntry", entityId: id, meta: { reference: entry.reference, sourceType: entry.sourceType } });
    return tx.journalEntry.update({ where: { id }, data: { status: "POSTED", postedAt: new Date(), postedById: actor.id } });
  });
}

/** Documents such as invoices are reversed through their own screen, so the document and ledger cannot disagree. */
export async function reverseManualJournal(db: PrismaClient, actor: AuthUser, id: string, input: { date: Date; reason: string }) {
  const entry = await db.journalEntry.findUnique({ where: { id }, select: { sourceType: true } });
  if (!entry) throw notFound("Journal not found");
  if (entry.sourceType !== "MANUAL") throw conflict(`This journal belongs to a ${entry.sourceType.toLowerCase()}. Void or reverse it there`);
  return db.$transaction((tx) => reverseEntry(tx, id, { date: input.date, reason: input.reason, actorId: actor.id }));
}

export async function listJournals(db: PrismaClient, input: { status?: "DRAFT" | "POSTED"; accountId?: string; page?: number }) {
  const pageSize = 50;
  const page = Math.max(1, input.page ?? 1);
  const where: Prisma.JournalEntryWhereInput = {
    ...(input.status ? { status: input.status } : {}),
    ...(input.accountId ? { lines: { some: { accountId: input.accountId } } } : {}),
  };
  const [rows, total] = await Promise.all([
    db.journalEntry.findMany({
      where, orderBy: [{ date: "desc" }, { reference: "desc" }], take: pageSize, skip: (page - 1) * pageSize,
      include: { lines: { select: { debit: true } }, reversedBy: { select: { id: true, reference: true } }, reverses: { select: { id: true, reference: true } } },
    }),
    db.journalEntry.count({ where }),
  ]);
  const items = rows.map(({ lines, ...row }) => ({ ...row, total: lines.reduce((sum, line) => sum.plus(line.debit.toString()), dec(0)).toFixed(2) }));
  return { items, total, page, pageSize };
}

export async function getJournal(db: PrismaClient, id: string) {
  const entry = await db.journalEntry.findUnique({
    where: { id },
    include: {
      lines: { include: { account: { select: { code: true, name: true } } } },
      reversedBy: { select: { id: true, reference: true } }, reverses: { select: { id: true, reference: true } },
      createdBy: { select: { email: true, name: true } }, postedBy: { select: { email: true, name: true } },
    },
  });
  if (!entry) throw notFound("Journal not found");
  return entry;
}

// ---- Periods ---------------------------------------------------------------------------------------------------

export async function listPeriods(db: PrismaClient) {
  return db.accountingPeriod.findMany({
    orderBy: { startsAt: "desc" }, take: 60,
    include: { lockedBy: { select: { email: true, name: true } }, _count: { select: { entries: { where: { status: "DRAFT" } } } } },
  });
}

/** Opens a month in advance, so it can be seen and locked before anything posts to it. */
export async function ensurePeriod(db: PrismaClient, date: Date) {
  return db.$transaction((tx) => periodFor(tx, date));
}

export async function setPeriodLocked(db: PrismaClient, actor: AuthUser, id: string, locked: boolean, reason?: string | null) {
  if (!locked && !reason?.trim()) throw badRequest("Give a reason for unlocking a period");
  await db.$transaction(async (tx) => {
    const moved = await tx.accountingPeriod.updateMany({
      where: { id, status: locked ? "OPEN" : "LOCKED" },
      data: locked ? { status: "LOCKED", lockedAt: new Date(), lockedById: actor.id } : { status: "OPEN", lockedAt: null, lockedById: null },
    });
    if (moved.count !== 1) throw conflict(locked ? "This period is already locked" : "This period is not locked");
    await audit(tx, { actorId: actor.id, action: locked ? "period.lock" : "period.unlock", entity: "AccountingPeriod", entityId: id, meta: { reason: reason?.trim() ?? null } });
  });
}

// ---- Invoice posting -------------------------------------------------------------------------------------------

export function invoiceBaseAmounts(invoice: { subtotal: { toString(): string }; tax: { toString(): string } }, rate: { toString(): string }) {
  const revenue = toBase(invoice.subtotal, rate);
  const tax = toBase(invoice.tax, rate);
  // The receivable is the sum of the rounded parts, so the journal always balances.
  return { revenue, tax, receivable: revenue.plus(tax) };
}

/** Dr receivable, Cr revenue, Cr VAT. Called when an invoice is issued, in the same transaction. */
export async function postInvoiceIssue(tx: Tx, invoiceId: string, input: { date: Date; actorId?: string | null }) {
  const invoice = await tx.invoice.findUniqueOrThrow({ where: { id: invoiceId }, include: { organisation: { select: { name: true } } } });
  if (dec(invoice.total).lte(0)) throw conflict("An invoice must have a total above zero");
  const rate = await rateFor(tx, invoice.currency, input.date);
  const { revenue, tax, receivable } = invoiceBaseAmounts(invoice, rate);
  const entry = await postEntry(tx, {
    date: input.date, description: `Invoice ${invoice.number} to ${invoice.organisation.name}`, actorId: input.actorId,
    sourceType: "INVOICE", sourceId: invoice.id, currency: invoice.currency, exchangeRate: rate,
    lines: [
      debit(await systemAccountId(tx, "AR"), receivable),
      credit(await systemAccountId(tx, "REVENUE"), revenue),
      credit(await systemAccountId(tx, "VAT_OUTPUT"), tax),
    ],
  });
  await tx.invoice.update({ where: { id: invoiceId }, data: { journalEntryId: entry.id, exchangeRate: rate.toString() } });
  return entry;
}

/** Posts journals for invoices issued before posting existed. Safe to re-run: it only touches invoices with none. */
export async function backfillInvoiceJournals(db: PrismaClient) {
  const invoices = await db.invoice.findMany({ where: { journalEntryId: null, status: { in: ["ISSUED", "PARTIALLY_PAID", "PAID"] } }, select: { id: true, number: true, issuedAt: true, createdAt: true } });
  const results: { number: string; ok: boolean; error?: string }[] = [];
  for (const invoice of invoices) {
    try {
      await db.$transaction((tx) => postInvoiceIssue(tx, invoice.id, { date: invoice.issuedAt ?? invoice.createdAt }));
      results.push({ number: invoice.number, ok: true });
    } catch (error) {
      results.push({ number: invoice.number, ok: false, error: error instanceof Error ? error.message : "Failed" });
    }
  }
  return results;
}
