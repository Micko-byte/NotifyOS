import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { loadSessionUser } from "../../packages/services/src/identity";
import { applyRetention, getCompanyDetails, getRetentionPolicy, REMOVED_TEXT, updateCompanyDetails, updateRetentionPolicy } from "../../packages/services/src/settings";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();
const DAY = 86400000;
const now = new Date("2026-12-04T03:00:00Z");
const daysAgo = (days: number) => new Date(now.getTime() - days * DAY);
let admin: NonNullable<Awaited<ReturnType<typeof loadSessionUser>>>;

beforeAll(() => assertTestDatabase());
afterAll(() => prisma.$disconnect());
beforeEach(async () => {
  await resetDatabase(prisma);
  const user = await makeUser(prisma, "admin@example.test", ["SUPER_ADMIN"]);
  admin = (await loadSessionUser(prisma, user.id, user.sessionVersion))!;
});

describe("company details", () => {
  it("starts empty, saves, trims, clears and audits", async () => {
    expect((await getCompanyDetails(prisma)).legalName).toBeNull();
    await updateCompanyDetails(prisma, admin, { legalName: "  Notify Labs Limited ", kraPin: "P051234567X" });
    const saved = await updateCompanyDetails(prisma, admin, { kraPin: "" });
    expect(saved.legalName).toBe("Notify Labs Limited");
    expect(saved.kraPin).toBeNull();
    const audits = await prisma.auditLog.findMany({ where: { action: "setting.update" } });
    expect(audits).toHaveLength(2);
  });
});

describe("retention policy", () => {
  it("keeps everything forever by default, so the nightly job deletes nothing", async () => {
    expect(await getRetentionPolicy(prisma)).toEqual({ readNotificationsDays: null, agentConversationDays: null, finishedWorkflowRunsDays: null });
    await prisma.notification.create({ data: { userId: admin.id, title: "Old", readAt: daysAgo(900), createdAt: daysAgo(900) } });
    expect(await applyRetention(prisma, now)).toEqual({ notificationsDeleted: 0, conversationsCleared: 0, workflowRunsDeleted: 0 });
    expect(await prisma.notification.count()).toBe(1);
  });

  it("refuses periods below the minimum", async () => {
    await expect(updateRetentionPolicy(prisma, admin, { readNotificationsDays: 1 })).rejects.toThrow(/from 7 to 3650/);
    await expect(updateRetentionPolicy(prisma, admin, { agentConversationDays: 29 })).rejects.toThrow(/from 30/);
  });

  it("deletes only old read notifications", async () => {
    await updateRetentionPolicy(prisma, admin, { readNotificationsDays: 30 });
    await prisma.notification.createMany({ data: [
      { userId: admin.id, title: "old read", readAt: daysAgo(40), createdAt: daysAgo(41) },
      { userId: admin.id, title: "old unread", createdAt: daysAgo(400) },
      { userId: admin.id, title: "recent read", readAt: daysAgo(5), createdAt: daysAgo(6) },
    ] });
    expect((await applyRetention(prisma, now)).notificationsDeleted).toBe(1);
    expect((await prisma.notification.findMany()).map((n) => n.title).sort()).toEqual(["old unread", "recent read"]);
  });

  it("clears old Sekani text but keeps cost, and skips runs waiting for approval", async () => {
    await updateRetentionPolicy(prisma, admin, { agentConversationDays: 90 });
    const agent = await prisma.agent.create({ data: { key: "test", instructions: "x", model: "m" } });
    const run = (startedAt: Date, extra = {}) => prisma.agentRun.create({ data: {
      agentId: agent.id, userId: admin.id, conversationId: randomUUID(), status: "COMPLETED", input: "What is our cash?", output: "KES 1,000",
      model: "m", inputTokens: 10, outputTokens: 5, costUsd: "0.01", startedAt, ...extra,
    } });
    const old = await run(daysAgo(100));
    await prisma.agentToolCall.create({ data: { runId: old.id, tool: "dashboard_summary", level: 1, permission: "dashboard.read", arguments: { q: 1 }, status: "EXECUTED", result: { cash: "1000" } } });
    const waiting = await run(daysAgo(100));
    await prisma.agentToolCall.create({ data: { runId: waiting.id, tool: "issue_invoice", level: 3, permission: "finance.write", arguments: { id: 1 }, status: "AWAITING_APPROVAL" } });
    const recent = await run(daysAgo(10));

    expect((await applyRetention(prisma, now)).conversationsCleared).toBe(1);
    const cleared = await prisma.agentRun.findUniqueOrThrow({ where: { id: old.id }, include: { toolCalls: true } });
    expect(cleared.input).toBe(REMOVED_TEXT);
    expect(cleared.output).toBeNull();
    expect(cleared.costUsd?.toString()).toBe("0.01");
    expect(cleared.inputTokens).toBe(10);
    expect(cleared.toolCalls[0].arguments).toEqual({});
    expect(cleared.toolCalls[0].result).toBeNull();
    expect((await prisma.agentRun.findUniqueOrThrow({ where: { id: waiting.id } })).input).toBe("What is our cash?");
    expect((await prisma.agentRun.findUniqueOrThrow({ where: { id: recent.id } })).input).toBe("What is our cash?");

    // A second run the same night finds nothing new.
    expect((await applyRetention(prisma, now)).conversationsCleared).toBe(0);
  });

  it("deletes only old successful background jobs, and records what it removed", async () => {
    await updateRetentionPolicy(prisma, admin, { finishedWorkflowRunsDays: 30 });
    await prisma.workflowRun.createMany({ data: [
      { type: "t", dedupeKey: "old-ok", payload: {}, status: "SUCCEEDED", finishedAt: daysAgo(60) },
      { type: "t", dedupeKey: "old-dead", payload: {}, status: "DEAD", finishedAt: daysAgo(60) },
      { type: "t", dedupeKey: "new-ok", payload: {}, status: "SUCCEEDED", finishedAt: daysAgo(2) },
    ] });
    expect((await applyRetention(prisma, now)).workflowRunsDeleted).toBe(1);
    expect((await prisma.workflowRun.findMany()).map((r) => r.dedupeKey).sort()).toEqual(["new-ok", "old-dead"]);
    expect(await prisma.auditLog.count({ where: { action: "retention.apply" } })).toBe(1);
  });

  it("setting a period back to empty keeps forever again", async () => {
    await updateRetentionPolicy(prisma, admin, { readNotificationsDays: 30 });
    expect((await updateRetentionPolicy(prisma, admin, { readNotificationsDays: null })).readNotificationsDays).toBeNull();
  });
});
