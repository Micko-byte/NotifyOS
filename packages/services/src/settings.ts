import { Prisma, type PrismaClient } from "@prisma/client";
import { audit } from "./audit";
import { badRequest } from "./errors";
import type { AuthUser } from "./rbac";

/**
 * Company-wide settings, kept as rows in CompanySetting.
 *
 * Retention only ever touches operational records: read notifications, the text of old Sekani conversations and
 * finished background jobs. Ledger entries, invoices, payments, documents, HR records, approvals, audit logs and webhook
 * receipts (which stop a payment from posting twice) are never deleted here. Every period starts as "keep forever", so
 * nothing is removed until a Super Admin or director chooses a period.
 */

export const COMPANY_FIELDS = ["legalName", "tradingName", "kraPin", "registrationNumber", "email", "phone", "address", "website"] as const;
export type CompanyField = (typeof COMPANY_FIELDS)[number];
export type CompanyDetails = Record<CompanyField, string | null>;

export const RETENTION_FIELDS = ["readNotificationsDays", "agentConversationDays", "finishedWorkflowRunsDays"] as const;
export type RetentionField = (typeof RETENTION_FIELDS)[number];
/** Null keeps records forever. */
export type RetentionPolicy = Record<RetentionField, number | null>;

/** The shortest period allowed for each, so a typo cannot wipe recent history. */
export const RETENTION_MINIMUM_DAYS: Record<RetentionField, number> = {
  readNotificationsDays: 7,
  agentConversationDays: 30,
  finishedWorkflowRunsDays: 30,
};
export const RETENTION_MAXIMUM_DAYS = 3650;

/** Put in place of removed conversation text, so usage and cost history stay intact. */
export const REMOVED_TEXT = "[Removed under the retention policy]";

const companyKey = (field: CompanyField) => `company.${field}`;
const retentionKey = (field: RetentionField) => `retention.${field}`;
const DAY = 86400000;

type SettingsDb = Pick<PrismaClient, "companySetting">;

async function readKeys(db: SettingsDb, keys: string[]) {
  const rows = await db.companySetting.findMany({ where: { key: { in: keys } } });
  return new Map(rows.map((row) => [row.key, row.value]));
}

export async function getCompanyDetails(db: SettingsDb): Promise<CompanyDetails> {
  const values = await readKeys(db, COMPANY_FIELDS.map(companyKey));
  return Object.fromEntries(COMPANY_FIELDS.map((field) => [field, values.get(companyKey(field)) ?? null])) as CompanyDetails;
}

/** Fields left out stay as they are; an empty string or null clears one. */
export async function updateCompanyDetails(db: PrismaClient, actor: AuthUser, input: Partial<Record<CompanyField, string | null>>) {
  const changed = COMPANY_FIELDS.filter((field) => field in input);
  await db.$transaction(async (tx) => {
    for (const field of changed) {
      const value = input[field]?.trim() || null;
      if (value === null) await tx.companySetting.deleteMany({ where: { key: companyKey(field) } });
      else await tx.companySetting.upsert({ where: { key: companyKey(field) }, update: { value }, create: { key: companyKey(field), value } });
    }
    await audit(tx, { actorId: actor.id, action: "setting.update", entity: "CompanySetting", entityId: null, meta: { group: "company", fields: changed } });
  });
  return getCompanyDetails(db);
}

export async function getRetentionPolicy(db: SettingsDb): Promise<RetentionPolicy> {
  const values = await readKeys(db, RETENTION_FIELDS.map(retentionKey));
  return Object.fromEntries(RETENTION_FIELDS.map((field) => {
    const raw = values.get(retentionKey(field));
    const days = raw ? Number.parseInt(raw, 10) : NaN;
    return [field, Number.isFinite(days) ? days : null];
  })) as RetentionPolicy;
}

/** Fields left out stay as they are; null means keep forever. The service checks the limits as well as the API. */
export async function updateRetentionPolicy(db: PrismaClient, actor: AuthUser, input: Partial<RetentionPolicy>) {
  const changed = RETENTION_FIELDS.filter((field) => field in input);
  for (const field of changed) {
    const days = input[field];
    if (days === null || days === undefined) continue;
    if (!Number.isInteger(days) || days < RETENTION_MINIMUM_DAYS[field] || days > RETENTION_MAXIMUM_DAYS) {
      throw badRequest(`${field} must be a whole number from ${RETENTION_MINIMUM_DAYS[field]} to ${RETENTION_MAXIMUM_DAYS}, or empty to keep forever`);
    }
  }
  await db.$transaction(async (tx) => {
    for (const field of changed) {
      const days = input[field];
      if (days === null || days === undefined) await tx.companySetting.deleteMany({ where: { key: retentionKey(field) } });
      else await tx.companySetting.upsert({ where: { key: retentionKey(field) }, update: { value: String(days) }, create: { key: retentionKey(field), value: String(days) } });
    }
    await audit(tx, { actorId: actor.id, action: "setting.update", entity: "CompanySetting", entityId: null, meta: { group: "retention", values: Object.fromEntries(changed.map((f) => [f, input[f] ?? null])) } });
  });
  return getRetentionPolicy(db);
}

export type RetentionResult = { notificationsDeleted: number; conversationsCleared: number; workflowRunsDeleted: number };

/**
 * Applies the policy once. The worker runs it daily; running it again the same day finds nothing new.
 * Sekani runs keep their tokens and cost, so usage reports do not change; only the words are removed.
 */
export async function applyRetention(db: PrismaClient, now = new Date()): Promise<RetentionResult> {
  const policy = await getRetentionPolicy(db);
  const cutoff = (days: number) => new Date(now.getTime() - days * DAY);
  const result: RetentionResult = { notificationsDeleted: 0, conversationsCleared: 0, workflowRunsDeleted: 0 };

  if (policy.readNotificationsDays !== null) {
    const { count } = await db.notification.deleteMany({ where: { readAt: { not: null, lt: cutoff(policy.readNotificationsDays) } } });
    result.notificationsDeleted = count;
  }

  if (policy.agentConversationDays !== null) {
    const before = cutoff(policy.agentConversationDays);
    // RUNNING is left alone, and so is any run with a tool call still waiting for someone to confirm or approve it.
    const runs = await db.agentRun.findMany({
      where: { status: { not: "RUNNING" }, startedAt: { lt: before }, input: { not: REMOVED_TEXT }, toolCalls: { none: { status: { in: ["AWAITING_CONFIRMATION", "AWAITING_APPROVAL"] } } } },
      select: { id: true },
    });
    const ids = runs.map((run) => run.id);
    if (ids.length) {
      await db.$transaction([
        db.agentToolCall.updateMany({ where: { runId: { in: ids } }, data: { arguments: {}, result: Prisma.DbNull, error: null } }),
        db.agentRun.updateMany({ where: { id: { in: ids } }, data: { input: REMOVED_TEXT, output: null, error: null } }),
      ]);
    }
    result.conversationsCleared = ids.length;
  }

  if (policy.finishedWorkflowRunsDays !== null) {
    // Only runs that succeeded. Retrying and dead runs stay for investigation.
    const { count } = await db.workflowRun.deleteMany({ where: { status: "SUCCEEDED", finishedAt: { lt: cutoff(policy.finishedWorkflowRunsDays) } } });
    result.workflowRunsDeleted = count;
  }

  if (result.notificationsDeleted || result.conversationsCleared || result.workflowRunsDeleted) {
    await audit(db, { actorId: null, action: "retention.apply", entity: "CompanySetting", entityId: null, meta: result });
  }
  return result;
}
