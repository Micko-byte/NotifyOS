import type { PrismaClient } from "@prisma/client";

export const DEFAULT_CURRENCY = "KES";

const CURRENCIES = [
  { code: "KES", name: "Kenyan Shilling" },
  { code: "USD", name: "US Dollar" },
  { code: "EUR", name: "Euro" },
  { code: "GBP", name: "British Pound" },
];

/** Starting configuration only. Rates are read from this table, so they can change without a code change. */
const TAX_RATES = [
  { code: "VAT16", name: "VAT 16%", rate: "0.1600", isDefault: true },
  { code: "ZERO", name: "Zero rated", rate: "0.0000", isDefault: false },
  { code: "EXEMPT", name: "Exempt", rate: "0.0000", isDefault: false },
];

/** Adds what is missing and never overwrites, so re-seeding cannot undo a later configuration change. */
export async function seedReferenceData(db: PrismaClient) {
  for (const currency of CURRENCIES) await db.currency.upsert({ where: { code: currency.code }, update: {}, create: currency });
  for (const rate of TAX_RATES) await db.taxRate.upsert({ where: { code: rate.code }, update: {}, create: rate });
}
