import { describe, expect, it } from "vitest";
import { companyKey, domainKey, phoneKey } from "../../packages/services/src/crm";
import { currentQuarter } from "../../packages/services/src/sales";
import { formatMoney, formatRate } from "../../src/lib/format";

describe("duplicate keys", () => {
  it("treats common company name variations as the same", () => {
    const key = companyKey("Acme Kenya Ltd");
    for (const name of ["ACME Kenya Limited", "acme kenya", "Acme  Kenya Ltd.", "Acme Kenya, Ltd"]) expect(companyKey(name), name).toBe(key);
    expect(companyKey("Acme Uganda Ltd")).not.toBe(key);
  });

  it("keeps a name that is only a suffix", () => {
    expect(companyKey("Limited")).toBe("limited");
  });

  it("normalises Kenyan phone numbers in any common form", () => {
    for (const phone of ["0712 345 678", "+254712345678", "254-712-345-678", "712345678", "(0712) 345678"]) expect(phoneKey(phone), phone).toBe("254712345678");
    expect(phoneKey("0110 123 456")).toBe("254110123456");
    expect(phoneKey("+44 20 7946 0958")).toBe("442079460958");
    expect(phoneKey("")).toBeNull();
    expect(phoneKey("n/a")).toBeNull();
  });

  it("reduces a URL to its domain", () => {
    expect(domainKey("https://www.Example.co.ke/about?x=1")).toBe("example.co.ke");
    expect(domainKey("example.co.ke")).toBe("example.co.ke");
    expect(domainKey("  ")).toBeNull();
  });
});

describe("money formatting", () => {
  it("groups thousands without passing through a float", () => {
    expect(formatMoney("1234567.5", "KES")).toBe("KES 1,234,567.50");
    expect(formatMoney("999", "USD")).toBe("USD 999.00");
    expect(formatMoney("0.10", "KES")).toBe("KES 0.10");
    expect(formatMoney("-1000.25", "KES")).toBe("-KES 1,000.25");
    // A float would lose the last digits of this value.
    expect(formatMoney("9007199254740993.99", "KES")).toBe("KES 9,007,199,254,740,993.99");
  });
});

describe("rate formatting", () => {
  it("shows a fraction as a percentage without float rounding", () => {
    expect(formatRate("0.16")).toBe("16%");
    expect(formatRate("0.1600")).toBe("16%");
    expect(formatRate("0.07")).toBe("7%");
    expect(formatRate("0.075")).toBe("7.5%");
    expect(formatRate("0")).toBe("0%");
    expect(formatRate("1")).toBe("100%");
    expect(formatRate("0.1234")).toBe("12.34%");
    // 0.07 * 100 is 7.000000000000001 in floats.
  });
});

describe("forecast period", () => {
  it("finds the calendar quarter", () => {
    const { start, end } = currentQuarter(new Date("2026-11-03T10:00:00Z"));
    expect(start.toISOString()).toBe("2026-10-01T00:00:00.000Z");
    expect(end.toISOString()).toBe("2026-12-31T23:59:59.999Z");
  });
});
