import type { PrismaClient } from "@prisma/client";
import { audit } from "./audit";
import { badRequest } from "./errors";
import type { AuthUser } from "./rbac";
import { decryptSecret, encryptSecret } from "./secrets";

/**
 * Integration credentials that a Super Admin can enter in Admin → Integrations.
 *
 * A value saved in the app is encrypted with ENCRYPTION_KEY and stored in CompanySetting under "integration.<NAME>".
 * It takes precedence over the same variable in the server environment, so a change made on the screen always applies.
 * Values are never sent back to the browser; the screen only learns whether one is set and where it came from.
 *
 * The keys that start the system (DATABASE_URL, AUTH_SECRET, AUTH_URL, ENCRYPTION_KEY, REDIS_URL) are not here:
 * they must live in the environment, because the app needs them before it can read the database.
 */

export const EDITABLE_VARIABLES = [
  "GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET",
  "OPENAI_API_KEY",
  "PAYSTACK_SECRET_KEY",
  "MPESA_ENV", "MPESA_CONSUMER_KEY", "MPESA_CONSUMER_SECRET", "MPESA_SHORTCODE", "MPESA_PASSKEY", "MPESA_CALLBACK_TOKEN",
  "SMTP_HOST", "SMTP_PORT", "SMTP_USER", "SMTP_PASSWORD", "EMAIL_FROM",
  "STORAGE_ENDPOINT", "STORAGE_REGION", "STORAGE_BUCKET", "STORAGE_ACCESS_KEY_ID", "STORAGE_SECRET_ACCESS_KEY",
] as const;
export type EditableVariable = (typeof EDITABLE_VARIABLES)[number];

/** Settings that are not secret, so the screen may show their current value. */
export const PLAIN_VARIABLES: readonly EditableVariable[] = ["MPESA_ENV", "MPESA_SHORTCODE", "SMTP_HOST", "SMTP_PORT", "SMTP_USER", "EMAIL_FROM", "STORAGE_ENDPOINT", "STORAGE_REGION", "STORAGE_BUCKET"];

const PREFIX = "integration.";
const REFRESH_MS = 30_000;

// Kept on globalThis: Next.js can load this module more than once in one process (API routes and pages are bundled
// separately), and every copy must see the same values.
type Cache = { saved: Map<string, string>; loadedAt: number };
const store = globalThis as typeof globalThis & { __notifyIntegrationConfig?: Cache };
const cache = (store.__notifyIntegrationConfig ??= { saved: new Map(), loadedAt: 0 });

/** The value the app should use: one saved in the app first, then the server environment. */
export function configValue(name: string): string | undefined {
  return cache.saved.get(name) || process.env[name] || undefined;
}

export function configSource(name: string): "app" | "environment" | null {
  if (cache.saved.get(name)) return "app";
  if (process.env[name]) return "environment";
  return null;
}

/**
 * Reloads saved values at most every 30 seconds, so every server and the worker pick up a change quickly.
 * A value that cannot be decrypted (for example after ENCRYPTION_KEY changed) is skipped, never used.
 */
export async function refreshConfig(db: Pick<PrismaClient, "companySetting">, force = false) {
  if (!force && Date.now() - cache.loadedAt < REFRESH_MS) return;
  const rows = await db.companySetting.findMany({ where: { key: { startsWith: PREFIX } } });
  const next = new Map<string, string>();
  for (const row of rows) {
    try {
      next.set(row.key.slice(PREFIX.length), decryptSecret(row.value));
    } catch {
      console.warn(`[config] Could not decrypt ${row.key.slice(PREFIX.length)}. Enter it again in Admin → Integrations`);
    }
  }
  cache.saved = next;
  cache.loadedAt = Date.now();
}

/** For tests: forget anything loaded from the database. */
export function resetConfigCache() {
  cache.saved = new Map();
  cache.loadedAt = 0;
}

/**
 * Saves or clears values. A non-empty string saves it; null clears the saved value, so the environment applies again.
 * Variables left out are untouched. The audit log records which names changed, never the values.
 */
export async function saveIntegrationValues(db: PrismaClient, actor: AuthUser, values: Partial<Record<EditableVariable, string | null>>) {
  const names = Object.keys(values) as EditableVariable[];
  for (const name of names) {
    if (!(EDITABLE_VARIABLES as readonly string[]).includes(name)) throw badRequest(`${name} cannot be set here`);
  }
  await db.$transaction(async (tx) => {
    for (const name of names) {
      const value = values[name]?.trim();
      if (value) await tx.companySetting.upsert({ where: { key: PREFIX + name }, update: { value: encryptSecret(value) }, create: { key: PREFIX + name, value: encryptSecret(value) } });
      else await tx.companySetting.deleteMany({ where: { key: PREFIX + name } });
    }
    await audit(tx, { actorId: actor.id, action: "integration.update", entity: "CompanySetting", entityId: null, meta: { variables: names } });
  });
  await refreshConfig(db, true);
}
