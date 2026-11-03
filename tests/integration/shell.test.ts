import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { acceptInvitation, createInvitation, loadSessionUser, setUserRoles } from "../../packages/services/src/identity";
import { listNotifications, markNotificationsRead, notify } from "../../packages/services/src/notifications";
import { globalSearch } from "../../packages/services/src/search";
import { integrationStatuses } from "../../packages/services/src/integrations";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();

async function actorFor(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  return (await loadSessionUser(prisma, userId, user.sessionVersion))!;
}

beforeAll(() => assertTestDatabase());
beforeEach(() => resetDatabase(prisma));
afterAll(() => prisma.$disconnect());

describe("notifications", () => {
  it("tells the inviter when an invitation is accepted", async () => {
    const admin = await actorFor((await makeUser(prisma, "admin@example.test", ["SUPER_ADMIN"])).id);
    const invite = await createInvitation(prisma, admin, { email: "new@example.test", roleNames: ["HR"] });
    await acceptInvitation(prisma, { token: invite.token, password: "a-long-test-password", name: "New Person" });
    const { items, unread } = await listNotifications(prisma, admin.id);
    expect(unread).toBe(1);
    expect(items[0].title).toBe("New Person joined Notify OS");
  });

  it("tells a user when someone else changes their roles, but not when they change their own", async () => {
    const admin = await actorFor((await makeUser(prisma, "admin@example.test", ["SUPER_ADMIN"])).id);
    await makeUser(prisma, "two@example.test", ["SUPER_ADMIN"]);
    const staff = await makeUser(prisma, "staff@example.test", ["HR"]);
    await setUserRoles(prisma, admin, staff.id, ["FINANCE"]);
    expect((await listNotifications(prisma, staff.id)).items[0].body).toContain("FINANCE");
    await setUserRoles(prisma, admin, admin.id, ["SUPER_ADMIN", "HR"]);
    expect((await listNotifications(prisma, admin.id)).unread).toBe(0);
  });

  it("cannot read or mark another user's notifications", async () => {
    const a = await makeUser(prisma, "a@example.test", ["HR"]);
    const b = await makeUser(prisma, "b@example.test", ["HR"]);
    await notify(prisma, { userId: a.id, title: "For A" });
    const row = await prisma.notification.findFirstOrThrow({ where: { userId: a.id } });
    expect((await listNotifications(prisma, b.id)).items).toEqual([]);
    await markNotificationsRead(prisma, b.id, [row.id]);
    expect((await listNotifications(prisma, a.id)).unread).toBe(1);
    await markNotificationsRead(prisma, a.id, [row.id]);
    expect((await listNotifications(prisma, a.id)).unread).toBe(0);
  });
});

describe("global search", () => {
  it("only searches sources the caller may read", async () => {
    const admin = await actorFor((await makeUser(prisma, "admin@example.test", ["SUPER_ADMIN"])).id);
    const member = await actorFor((await makeUser(prisma, "member@example.test", ["TEAM_MEMBER"])).id);
    expect((await globalSearch(prisma, admin, "MEMBER@")).map((r) => r.subtitle)).toEqual(["member@example.test"]);
    expect(await globalSearch(prisma, member, "member@")).toEqual([]);
  });

  it("treats wildcard characters and quotes as plain text", async () => {
    const admin = await actorFor((await makeUser(prisma, "admin@example.test", ["SUPER_ADMIN"])).id);
    expect(await globalSearch(prisma, admin, "%")).toEqual([]);
    expect(await globalSearch(prisma, admin, "' OR 1=1 --")).toEqual([]);
  });
});

describe("integration status", () => {
  it("reports presence without exposing values, and rejects a short encryption key", () => {
    const before = { ...process.env };
    process.env.ENCRYPTION_KEY = "short-key-1234";
    process.env.OPENAI_API_KEY = "example-value-should-not-appear";
    const statuses = integrationStatuses();
    expect(statuses.find((s) => s.key === "encryption")?.configured).toBe(false);
    expect(statuses.find((s) => s.key === "openai")?.configured).toBe(true);
    expect(JSON.stringify(statuses)).not.toContain("example-value-should-not-appear");
    expect(JSON.stringify(statuses)).not.toContain("short-key-1234");
    process.env = before;
  });
});
