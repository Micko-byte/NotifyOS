import Decimal from "decimal.js";

export type JournalLine = { accountId: string; debit: string; credit: string };
export type Period = { status: "OPEN" | "LOCKED"; start: Date; end: Date };

export class AccountingError extends Error {}

/** Every posted journal must balance; each line is exactly one-sided and non-negative. */
export function validateJournal(lines: JournalLine[]) {
  if (lines.length < 2) throw new AccountingError("Journal needs at least two lines");
  let debit = new Decimal(0), credit = new Decimal(0);
  for (const l of lines) {
    const d = new Decimal(l.debit), c = new Decimal(l.credit);
    if (d.isNeg() || c.isNeg()) throw new AccountingError("Negative amounts are not allowed");
    if (d.gt(0) === c.gt(0)) throw new AccountingError("Each line must have exactly one of debit or credit");
    debit = debit.plus(d); credit = credit.plus(c);
  }
  if (!debit.eq(credit)) throw new AccountingError(`Journal unbalanced: debit ${debit} vs credit ${credit}`);
  return { debit, credit };
}

/** Reversal creates NEW swapped lines; the original is never mutated (posted journals are immutable). */
export function buildReversal(lines: JournalLine[]): JournalLine[] {
  validateJournal(lines);
  return lines.map((l) => ({ accountId: l.accountId, debit: l.credit, credit: l.debit }));
}

export function assertPeriodOpen(period: Period | undefined, date: Date) {
  if (!period) throw new AccountingError("No accounting period covers this date");
  if (date < period.start || date > period.end) throw new AccountingError("Date outside period");
  if (period.status === "LOCKED") throw new AccountingError("Accounting period is locked");
}

export type InvoiceItem = { quantity: string; unitPrice: string; discount?: string; taxRate: string };

/** Server-side invoice maths. Tax rates come from configuration, never hardcoded. */
export function invoiceTotals(items: InvoiceItem[]) {
  let subtotal = new Decimal(0), tax = new Decimal(0);
  for (const i of items) {
    const net = new Decimal(i.quantity).mul(i.unitPrice).minus(i.discount ?? 0)
      .toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
    if (net.isNeg()) throw new AccountingError("Line total cannot be negative");
    subtotal = subtotal.plus(net);
    tax = tax.plus(net.mul(i.taxRate).toDecimalPlaces(2, Decimal.ROUND_HALF_UP));
  }
  return { subtotal, tax, total: subtotal.plus(tax) };
}

/** Trial balance from POSTED journals only. */
export function trialBalance(posted: JournalLine[][]) {
  const m = new Map<string, Decimal>();
  for (const lines of posted) for (const l of lines)
    m.set(l.accountId, (m.get(l.accountId) ?? new Decimal(0)).plus(l.debit).minus(l.credit));
  const total = [...m.values()].reduce((a, b) => a.plus(b), new Decimal(0));
  return { balances: m, balanced: total.isZero() };
}

/** Idempotent webhook handling: same provider event id must not create a second payment. */
export function shouldProcessWebhook(seen: Set<string>, provider: string, eventId: string) {
  const key = `${provider}:${eventId}`;
  if (seen.has(key)) return false;
  seen.add(key); return true;
}
