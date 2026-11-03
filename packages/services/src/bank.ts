import { createHash } from "node:crypto";
import { Prisma, type PrismaClient } from "@prisma/client";
import { audit } from "./audit";
import { AppError, badRequest, conflict, notFound } from "./errors";
import { dec } from "./ledger";
import type { AuthUser } from "./rbac";

export type StatementRow = { date: Date; description: string; amount: string; reference: string | null };

function splitCsvLine(line: string) {
  const cells: string[] = [];
  let current = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (quoted && line[i + 1] === '"') { current += '"'; i++; } else quoted = !quoted;
    } else if (char === "," && !quoted) {
      cells.push(current.trim());
      current = "";
    } else current += char;
  }
  cells.push(current.trim());
  return cells;
}

function parseDate(text: string) {
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const dmy = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  const parts = iso ? [iso[1], iso[2], iso[3]] : dmy ? [dmy[3], dmy[2], dmy[1]] : null;
  if (!parts) return null;
  const date = new Date(Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2])));
  return date.getUTCMonth() === Number(parts[1]) - 1 ? date : null;
}

/** Columns: date, description, amount, reference (optional). A header row is skipped. Money in is positive. */
export function parseStatementCsv(csv: string) {
  const rows: StatementRow[] = [];
  const errors: string[] = [];
  const lines = csv.replace(/^﻿/, "").split(/\r?\n/);
  lines.forEach((line, index) => {
    if (!line.trim()) return;
    const [rawDate, description, rawAmount, reference] = splitCsvLine(line);
    if (index === 0 && !parseDate(rawDate ?? "")) return;
    const date = parseDate(rawDate ?? "");
    const amount = (rawAmount ?? "").replace(/,/g, "");
    if (!date) errors.push(`Line ${index + 1}: the date must look like 2026-11-30 or 30/11/2026`);
    else if (!/^-?\d{1,16}(\.\d{1,2})?$/.test(amount) || dec(amount).isZero()) errors.push(`Line ${index + 1}: the amount must be a non-zero number such as -1500.50`);
    else if (!description) errors.push(`Line ${index + 1}: the description is missing`);
    else rows.push({ date, description: description.slice(0, 500), amount: dec(amount).toFixed(2), reference: reference?.slice(0, 120) || null });
  });
  return { rows, errors };
}

async function requireBankAccount(db: Pick<PrismaClient, "account">, id: string) {
  const account = await db.account.findUnique({ where: { id } });
  if (!account || !account.isCash) throw badRequest("Choose a cash or bank account");
  return account;
}

/** All or nothing. Rows already imported are skipped, so re-importing an overlapping statement is safe. */
export async function importStatement(db: PrismaClient, actor: AuthUser, input: { accountId: string; csv: string }) {
  await requireBankAccount(db, input.accountId);
  const { rows, errors } = parseStatementCsv(input.csv);
  if (errors.length > 0) throw new AppError("bad_request", 400, `The statement has ${errors.length} problem${errors.length === 1 ? "" : "s"}. Nothing was imported.`, { errors: errors.slice(0, 20) });
  if (rows.length === 0) throw badRequest("The statement has no rows");
  // Identical rows within one file are real (two equal charges on one day), so each occurrence gets its own key.
  const seen = new Map<string, number>();
  const data = rows.map((row) => {
    const base = [row.date.toISOString().slice(0, 10), row.amount, row.description, row.reference ?? ""].join("|");
    const occurrence = seen.get(base) ?? 0;
    seen.set(base, occurrence + 1);
    return { ...row, accountId: input.accountId, dedupeKey: createHash("sha256").update(`${base}|${occurrence}`).digest("hex") };
  });
  return db.$transaction(async (tx) => {
    const created = await tx.bankStatementLine.createMany({ data, skipDuplicates: true });
    await audit(tx, { actorId: actor.id, action: "bank.import", entity: "Account", entityId: input.accountId, meta: { rows: rows.length, imported: created.count } });
    return { imported: created.count, skipped: rows.length - created.count };
  });
}

/** A reversed journal and its reversal cancel out, so neither is shown as waiting for a statement line. */
const outstandingLine = (accountId: string): Prisma.JournalLineWhereInput => ({
  accountId, bankMatch: null, entry: { status: "POSTED", reversesId: null, reversedBy: null },
});

export async function reconciliation(db: PrismaClient, accountId: string) {
  const account = await requireBankAccount(db, accountId);
  const [statementLines, ledgerLines, book] = await Promise.all([
    db.bankStatementLine.findMany({ where: { accountId }, orderBy: { date: "desc" }, take: 500, include: { match: { include: { journalLine: { include: { entry: { select: { id: true, reference: true, description: true } } } } } } } }),
    db.journalLine.findMany({ where: outstandingLine(accountId), include: { entry: { select: { id: true, reference: true, date: true, description: true } } }, orderBy: { entry: { date: "desc" } }, take: 500 }),
    db.journalLine.aggregate({ where: { accountId, entry: { status: "POSTED" } }, _sum: { debit: true, credit: true } }),
  ]);
  const signed = (line: { debit: { toString(): string }; credit: { toString(): string } }) => dec(line.debit).minus(line.credit.toString()).toFixed(2);
  const outstanding = ledgerLines.map((line) => ({ id: line.id, amount: signed(line), date: line.entry.date, reference: line.entry.reference, entryId: line.entry.id, description: line.entry.description }));
  const unmatched = statementLines.filter((line) => !line.match);
  const sum = (values: string[]) => values.reduce((total, value) => total.plus(value), dec(0)).toFixed(2);
  return {
    account: { id: account.id, code: account.code, name: account.name },
    bookBalance: dec(book._sum.debit ?? 0).minus(book._sum.credit?.toString() ?? 0).toFixed(2),
    matchedCount: statementLines.length - unmatched.length,
    unmatchedStatementTotal: sum(unmatched.map((line) => line.amount.toString())),
    outstandingLedgerTotal: sum(outstanding.map((line) => line.amount)),
    statementLines: statementLines.map((line) => ({
      id: line.id, date: line.date, description: line.description, reference: line.reference, amount: line.amount.toFixed(2),
      match: line.match ? { id: line.match.id, reference: line.match.journalLine.entry.reference, entryId: line.match.journalLine.entry.id } : null,
      // Same amount only, closest date first.
      candidates: line.match ? [] : outstanding
        .filter((entry) => entry.amount === line.amount.toFixed(2))
        .sort((a, b) => Math.abs(a.date.getTime() - line.date.getTime()) - Math.abs(b.date.getTime() - line.date.getTime()))
        .slice(0, 10),
    })),
    outstanding,
  };
}

export async function matchStatementLine(db: PrismaClient, actor: AuthUser, input: { statementLineId: string; journalLineId: string }) {
  const [statement, journal] = await Promise.all([
    db.bankStatementLine.findUnique({ where: { id: input.statementLineId } }),
    db.journalLine.findUnique({ where: { id: input.journalLineId }, include: { entry: { select: { status: true, reversesId: true, reversedBy: { select: { id: true } } } } } }),
  ]);
  if (!statement) throw notFound("Statement line not found");
  if (!journal) throw notFound("Journal line not found");
  if (journal.accountId !== statement.accountId) throw badRequest("The journal line is on a different account");
  if (journal.entry.status !== "POSTED") throw conflict("Only a posted journal can be matched");
  if (journal.entry.reversesId || journal.entry.reversedBy) throw conflict("A reversed journal cannot be matched");
  if (!dec(journal.debit).minus(journal.credit.toString()).eq(statement.amount.toString())) throw conflict("The amounts must be equal to match");
  try {
    return await db.$transaction(async (tx) => {
      const match = await tx.bankMatch.create({ data: { ...input, matchedById: actor.id } });
      await audit(tx, { actorId: actor.id, action: "bank.match", entity: "BankMatch", entityId: match.id, meta: input });
      return match;
    });
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") throw conflict("One of these is already matched");
    throw error;
  }
}

export async function unmatchStatementLine(db: PrismaClient, actor: AuthUser, matchId: string) {
  await db.$transaction(async (tx) => {
    const deleted = await tx.bankMatch.deleteMany({ where: { id: matchId } });
    if (deleted.count !== 1) throw notFound("Match not found");
    await audit(tx, { actorId: actor.id, action: "bank.unmatch", entity: "BankMatch", entityId: matchId });
  });
}
