import type { AccountType, CashFlowCategory, PrismaClient } from "@prisma/client";
import { seedAgents } from "./agent-registry";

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

type SeedAccount = { code: string; name: string; type: AccountType; systemKey?: string; isCash?: boolean; cashFlowCategory?: CashFlowCategory };

/** A starting chart of accounts. Accountants can add to and rename it. System keys tell automation where to post. */
const ACCOUNTS: SeedAccount[] = [
  { code: "1000", name: "Cash on hand", type: "ASSET", isCash: true },
  { code: "1010", name: "Bank account", type: "ASSET", isCash: true },
  { code: "1100", name: "Accounts receivable", type: "ASSET", systemKey: "AR" },
  { code: "1200", name: "VAT recoverable", type: "ASSET", systemKey: "VAT_INPUT" },
  { code: "1500", name: "Equipment", type: "ASSET", cashFlowCategory: "INVESTING" },
  { code: "2000", name: "Accounts payable", type: "LIABILITY", systemKey: "AP" },
  { code: "2100", name: "VAT payable", type: "LIABILITY", systemKey: "VAT_OUTPUT" },
  { code: "2500", name: "Loans", type: "LIABILITY", cashFlowCategory: "FINANCING" },
  { code: "3000", name: "Owner's capital", type: "EQUITY", cashFlowCategory: "FINANCING" },
  { code: "3100", name: "Retained earnings", type: "EQUITY" },
  { code: "4000", name: "Sales revenue", type: "REVENUE", systemKey: "REVENUE" },
  { code: "4900", name: "Exchange gains and losses", type: "REVENUE", systemKey: "FX" },
  { code: "5000", name: "General expenses", type: "EXPENSE" },
  { code: "5100", name: "Salaries", type: "EXPENSE" },
  { code: "5200", name: "Rent", type: "EXPENSE" },
  { code: "5300", name: "Utilities", type: "EXPENSE" },
  { code: "5400", name: "Software", type: "EXPENSE" },
  { code: "5500", name: "Marketing", type: "EXPENSE" },
  { code: "5600", name: "Travel", type: "EXPENSE" },
  { code: "5700", name: "Professional fees", type: "EXPENSE" },
  { code: "5800", name: "Bank charges", type: "EXPENSE" },
];

/** Adds what is missing and never overwrites, so re-seeding cannot undo a later configuration change. */
export async function seedReferenceData(db: PrismaClient) {
  for (const currency of CURRENCIES) await db.currency.upsert({ where: { code: currency.code }, update: {}, create: currency });
  for (const rate of TAX_RATES) await db.taxRate.upsert({ where: { code: rate.code }, update: {}, create: rate });
  for (const account of ACCOUNTS) await db.account.upsert({ where: { code: account.code }, update: {}, create: account });
  await seedAgents(db);
}
