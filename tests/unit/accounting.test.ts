import { describe, it, expect } from "vitest";
import { validateJournal, buildReversal, assertPeriodOpen, invoiceTotals, trialBalance, shouldProcessWebhook } from "../../packages/services/src/accounting";

const j = [{ accountId: "cash", debit: "1160.00", credit: "0" }, { accountId: "rev", debit: "0", credit: "1000.00" }, { accountId: "vat", debit: "0", credit: "160.00" }];
describe("accounting", () => {
  it("accepts balanced journal", () => expect(validateJournal(j).debit.toString()).toBe("1160"));
  it("rejects unbalanced", () => expect(() => validateJournal([{ accountId: "a", debit: "10", credit: "0" }, { accountId: "b", debit: "0", credit: "9.99" }])).toThrow(/unbalanced/));
  it("rejects two-sided and negative lines", () => {
    expect(() => validateJournal([{ accountId: "a", debit: "5", credit: "5" }, { accountId: "b", debit: "0", credit: "0" }])).toThrow();
    expect(() => validateJournal([{ accountId: "a", debit: "-5", credit: "0" }, { accountId: "b", debit: "0", credit: "-5" }])).toThrow();
  });
  it("reversal swaps without mutating original", () => {
    const copy = JSON.stringify(j); const r = buildReversal(j);
    expect(JSON.stringify(j)).toBe(copy); expect(r[0].credit).toBe("1160.00");
    expect(trialBalance([j, r]).balances.get("cash")!.isZero()).toBe(true);
  });
  it("locked period blocks posting", () => {
    const p = { status: "LOCKED" as const, start: new Date("2026-10-01"), end: new Date("2026-10-31") };
    expect(() => assertPeriodOpen(p, new Date("2026-10-15"))).toThrow(/locked/);
    expect(() => assertPeriodOpen(undefined, new Date())).toThrow();
  });
  it("invoice totals use decimals with configured tax", () => {
    const t = invoiceTotals([{ quantity: "3", unitPrice: "333.33", taxRate: "0.16" }, { quantity: "1", unitPrice: "0.10", taxRate: "0.16" }]);
    expect(t.subtotal.toString()).toBe("1000.09"); expect(t.tax.toString()).toBe("160.02"); expect(t.total.toString()).toBe("1160.11");
  });
  it("deduplicates webhooks", () => {
    const s = new Set<string>();
    expect(shouldProcessWebhook(s, "paystack", "e1")).toBe(true);
    expect(shouldProcessWebhook(s, "paystack", "e1")).toBe(false);
  });
});
