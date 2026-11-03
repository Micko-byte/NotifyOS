import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PrismaClient } from "@prisma/client";
import { generate } from "otplib";
import {
  acceptInvitation, authenticateCredentials, authorizeGoogleSignIn, beginMfaEnrollment, changeOwnPassword, confirmMfaEnrollment,
  createBootstrapInvitation, createInvitation, createPasswordReset, hashPassword, loadSessionUser, LoginError, resetUserMfa,
  revokeInvitation, setUserRoles, setUserStatus,
} from "../../packages/services/src/identity";
import { hitRateLimit } from "../../packages/services/src/rate-limit";
import { assertTestDatabase, makeUser, resetDatabase } from "../support/db";

const prisma = new PrismaClient();
const PASSWORD = "a-long-test-password";
const ip = "198.51.100.7";

async function actorFor(userId: string) {
  const user = await prisma.user.findUniqueOrThrow({ where: { id: userId } });
  return (await loadSessionUser(prisma, userId, user.sessionVersion))!;
}

async function loginFails(email: string, password: string, code: string, totp?: string) {
  await expect(authenticateCredentials(prisma, { email, password, ip, totp })).rejects.toSatisfy((e: unknown) => e instanceof LoginError && e.code === code);
}

beforeAll(() => assertTestDatabase());
beforeEach(() => resetDatabase(prisma));
afterAll(() => prisma.$disconnect());

describe("invitation flow", () => {
  it("activates a user once, then the token is dead", async () => {
    const admin = await makeUser(prisma, "admin@example.test", ["SUPER_ADMIN"]);
    const invite = await createInvitation(prisma, await actorFor(admin.id), { email: "New.Person@Example.test", roleNames: ["FINANCE"] });
    expect(invite.email).toBe("new.person@example.test");

    const stored = await prisma.invitation.findUniqueOrThrow({ where: { id: invite.id } });
    expect(stored.tokenHash).not.toBe(invite.token);

    await loginFails("new.person@example.test", PASSWORD, "invalid");
    await acceptInvitation(prisma, { token: invite.token, password: PASSWORD, name: "New Person" });
    const session = await authenticateCredentials(prisma, { email: "new.person@example.test", password: PASSWORD, ip });
    const user = await loadSessionUser(prisma, session.id, session.sessionVersion);
    expect(user?.roles.map((r) => r.name)).toEqual(["FINANCE"]);

    await expect(acceptInvitation(prisma, { token: invite.token, password: "another-long-password" })).rejects.toThrow(/invalid or has expired/);
  });

  it("rejects expired, revoked and unknown tokens, and short passwords", async () => {
    const admin = await actorFor((await makeUser(prisma, "admin@example.test", ["SUPER_ADMIN"])).id);
    const expired = await createInvitation(prisma, admin, { email: "a@example.test", roleNames: ["HR"] });
    await prisma.invitation.update({ where: { id: expired.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    await expect(acceptInvitation(prisma, { token: expired.token, password: PASSWORD })).rejects.toThrow(/expired/);

    const revoked = await createInvitation(prisma, admin, { email: "b@example.test", roleNames: ["HR"] });
    await revokeInvitation(prisma, admin, revoked.id);
    await expect(acceptInvitation(prisma, { token: revoked.token, password: PASSWORD })).rejects.toThrow(/expired/);

    await expect(acceptInvitation(prisma, { token: "x".repeat(43), password: PASSWORD })).rejects.toThrow(/expired/);
    const live = await createInvitation(prisma, admin, { email: "c@example.test", roleNames: ["HR"] });
    await expect(acceptInvitation(prisma, { token: live.token, password: "short" })).rejects.toThrow(/at least 12/);
  });

  it("a second invitation kills the first link", async () => {
    const admin = await actorFor((await makeUser(prisma, "admin@example.test", ["SUPER_ADMIN"])).id);
    const first = await createInvitation(prisma, admin, { email: "a@example.test", roleNames: ["HR"] });
    await createInvitation(prisma, admin, { email: "a@example.test", roleNames: ["HR"] });
    await expect(acceptInvitation(prisma, { token: first.token, password: PASSWORD })).rejects.toThrow(/expired/);
  });

  it("refuses to invite someone who already has an account", async () => {
    const admin = await actorFor((await makeUser(prisma, "admin@example.test", ["SUPER_ADMIN"])).id);
    await makeUser(prisma, "taken@example.test", ["HR"]);
    await expect(createInvitation(prisma, admin, { email: "taken@example.test", roleNames: ["HR"] })).rejects.toThrow(/already has an account/);
  });

  it("bootstraps a seeded admin only while they are still invited", async () => {
    await makeUser(prisma, "seeded@example.test", ["SUPER_ADMIN"], { status: "INVITED" });
    const { token } = await createBootstrapInvitation(prisma, "seeded@example.test");
    await acceptInvitation(prisma, { token, password: PASSWORD });
    await expect(createBootstrapInvitation(prisma, "seeded@example.test")).rejects.toThrow(/already activated/);
    await expect(createBootstrapInvitation(prisma, "nobody@example.test")).rejects.toThrow(/No seeded user/);
  });
});

describe("login", () => {
  it("gives the same error for a wrong password and an unknown email", async () => {
    await makeUser(prisma, "a@example.test", ["HR"], { passwordHash: await hashPassword(PASSWORD) });
    await loginFails("a@example.test", "wrong-password-here", "invalid");
    await loginFails("ghost@example.test", PASSWORD, "invalid");
  });

  it("refuses suspended users and invalidates their existing session", async () => {
    const admin = await actorFor((await makeUser(prisma, "admin@example.test", ["SUPER_ADMIN"])).id);
    const user = await makeUser(prisma, "a@example.test", ["HR"], { passwordHash: await hashPassword(PASSWORD) });
    expect(await loadSessionUser(prisma, user.id, user.sessionVersion)).not.toBeNull();

    await setUserStatus(prisma, admin, user.id, "SUSPENDED");
    expect(await loadSessionUser(prisma, user.id, user.sessionVersion)).toBeNull();
    await loginFails("a@example.test", PASSWORD, "invalid");
  });

  it("applies role changes on the next request", async () => {
    const admin = await actorFor((await makeUser(prisma, "admin@example.test", ["SUPER_ADMIN"])).id);
    const user = await makeUser(prisma, "a@example.test", ["HR"]);
    await setUserRoles(prisma, admin, user.id, ["FINANCE"]);
    const reloaded = await loadSessionUser(prisma, user.id, user.sessionVersion);
    expect(reloaded?.roles.map((r) => r.name)).toEqual(["FINANCE"]);
  });

  it("locks out after 10 failures from one address and writes an audit row", async () => {
    await makeUser(prisma, "a@example.test", ["HR"], { passwordHash: await hashPassword(PASSWORD) });
    for (let i = 0; i < 10; i++) await loginFails("a@example.test", "wrong-password-here", "invalid");
    await loginFails("a@example.test", PASSWORD, "rate_limited");
    expect(await prisma.auditLog.count({ where: { action: "auth.login_failed" } })).toBe(10);
  });

  it("changing a password ends existing sessions and requires the current one", async () => {
    const user = await makeUser(prisma, "a@example.test", ["HR"], { passwordHash: await hashPassword(PASSWORD) });
    await expect(changeOwnPassword(prisma, user.id, { currentPassword: "wrong-password-here", newPassword: "another-long-password" })).rejects.toThrow(/incorrect/);
    await changeOwnPassword(prisma, user.id, { currentPassword: PASSWORD, newPassword: "another-long-password" });
    expect(await loadSessionUser(prisma, user.id, user.sessionVersion)).toBeNull();
    await loginFails("a@example.test", PASSWORD, "invalid");
  });
});

describe("Google sign-in is invitation-only", () => {
  it("never creates an account", async () => {
    expect(await authorizeGoogleSignIn(prisma, { email: "stranger@example.test", emailVerified: true })).toBeNull();
    expect(await prisma.user.count()).toBe(0);
  });

  it("requires a verified email", async () => {
    await makeUser(prisma, "a@example.test", ["HR"]);
    expect(await authorizeGoogleSignIn(prisma, { email: "a@example.test", emailVerified: false })).toBeNull();
  });

  it("activates a seeded admin and an invited user, and refuses suspended or expired", async () => {
    const seeded = await makeUser(prisma, "seeded@example.test", ["SUPER_ADMIN"], { status: "INVITED" });
    expect((await authorizeGoogleSignIn(prisma, { email: "seeded@example.test", emailVerified: true }))?.id).toBe(seeded.id);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: seeded.id } })).status).toBe("ACTIVE");

    const admin = await actorFor(seeded.id);
    const live = await createInvitation(prisma, admin, { email: "live@example.test", roleNames: ["HR"] });
    expect(await authorizeGoogleSignIn(prisma, { email: "live@example.test", emailVerified: true })).not.toBeNull();
    await expect(acceptInvitation(prisma, { token: live.token, password: PASSWORD })).rejects.toThrow(/expired/);

    const expired = await createInvitation(prisma, admin, { email: "old@example.test", roleNames: ["HR"] });
    await prisma.invitation.update({ where: { id: expired.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect(await authorizeGoogleSignIn(prisma, { email: "old@example.test", emailVerified: true })).toBeNull();

    await makeUser(prisma, "out@example.test", ["HR"], { status: "SUSPENDED" });
    expect(await authorizeGoogleSignIn(prisma, { email: "out@example.test", emailVerified: true })).toBeNull();
  });
});

describe("admin rules", () => {
  it("non-Super-Admins cannot grant admin roles, change admins, or edit themselves", async () => {
    const founder = await actorFor((await makeUser(prisma, "founder@example.test", ["FOUNDER_DIRECTOR"])).id);
    const superAdmin = await makeUser(prisma, "root@example.test", ["SUPER_ADMIN"], { passwordHash: await hashPassword(PASSWORD) });
    const staff = await makeUser(prisma, "staff@example.test", ["TEAM_MEMBER"]);

    await expect(createInvitation(prisma, founder, { email: "x@example.test", roleNames: ["SUPER_ADMIN"] })).rejects.toThrow(/cannot grant/);
    await expect(createInvitation(prisma, founder, { email: "x@example.test", roleNames: ["FOUNDER_DIRECTOR"] })).rejects.toThrow(/cannot grant/);
    await expect(createInvitation(prisma, founder, { email: "x@example.test", roleNames: ["HR"] })).rejects.toThrow(/cannot grant/);
    await expect(setUserRoles(prisma, founder, staff.id, ["SUPER_ADMIN"])).rejects.toThrow(/cannot grant/);
    await expect(setUserRoles(prisma, founder, founder.id, ["FOUNDER_DIRECTOR", "HR"])).rejects.toThrow(/Super Admin/);

    await expect(setUserStatus(prisma, founder, superAdmin.id, "SUSPENDED")).rejects.toThrow(/Super Admin/);
    await expect(setUserRoles(prisma, founder, superAdmin.id, [])).rejects.toThrow(/Super Admin/);
    await expect(createPasswordReset(prisma, founder, superAdmin.id)).rejects.toThrow(/Super Admin/);
    await expect(resetUserMfa(prisma, founder, superAdmin.id)).rejects.toThrow(/Super Admin/);

    await setUserRoles(prisma, founder, staff.id, ["TEAM_MEMBER", "MARKETING"]);
    const log = await prisma.auditLog.findFirstOrThrow({ where: { action: "user.roles_change", entityId: staff.id } });
    expect(log.actorId).toBe(founder.id);
    expect(log.meta).toEqual({ added: ["MARKETING"], removed: [] });
  });

  it("the last Super Admin cannot be removed or suspended", async () => {
    const root = await actorFor((await makeUser(prisma, "root@example.test", ["SUPER_ADMIN"])).id);
    await expect(setUserRoles(prisma, root, root.id, [])).rejects.toThrow(/last Super Admin/);

    const second = await makeUser(prisma, "two@example.test", ["SUPER_ADMIN"]);
    await setUserStatus(prisma, root, second.id, "SUSPENDED");
    await expect(setUserRoles(prisma, root, root.id, ["HR"])).rejects.toThrow(/last Super Admin/);

    expect(await prisma.userRole.count({ where: { role: { name: "SUPER_ADMIN" } } })).toBe(2);
  });

  it("a reset link sets a new password and ends old sessions", async () => {
    const admin = await actorFor((await makeUser(prisma, "admin@example.test", ["SUPER_ADMIN"])).id);
    const user = await makeUser(prisma, "a@example.test", ["HR"], { passwordHash: await hashPassword(PASSWORD) });
    const { token } = await createPasswordReset(prisma, admin, user.id);
    await acceptInvitation(prisma, { token, password: "brand-new-password-1" });
    expect(await loadSessionUser(prisma, user.id, user.sessionVersion)).toBeNull();
    await loginFails("a@example.test", PASSWORD, "invalid");
    await expect(authenticateCredentials(prisma, { email: "a@example.test", password: "brand-new-password-1", ip })).resolves.toBeTruthy();
  });
});

describe("MFA", () => {
  it("is optional, encrypted at rest, and enforced once confirmed", async () => {
    const user = await makeUser(prisma, "a@example.test", ["HR"], { passwordHash: await hashPassword(PASSWORD) });
    const { secret } = await beginMfaEnrollment(prisma, user.id);
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: user.id } });
    expect(stored.mfaSecret).not.toContain(secret);

    // Not enforced until the first code is confirmed.
    await expect(authenticateCredentials(prisma, { email: "a@example.test", password: PASSWORD, ip })).resolves.toBeTruthy();
    await expect(confirmMfaEnrollment(prisma, user.id, "000000")).rejects.toThrow(/not correct/);
    await confirmMfaEnrollment(prisma, user.id, await generate({ secret }));

    await loginFails("a@example.test", PASSWORD, "mfa_required");
    await loginFails("a@example.test", PASSWORD, "mfa_invalid", "000000");
    await loginFails("a@example.test", "wrong-password-here", "invalid", await generate({ secret }));
    await expect(authenticateCredentials(prisma, { email: "a@example.test", password: PASSWORD, ip, totp: await generate({ secret }) })).resolves.toBeTruthy();
  });
});

describe("rate limiter", () => {
  it("counts atomically under concurrency and allows exactly the limit", async () => {
    const results = await Promise.allSettled(Array.from({ length: 20 }, () => hitRateLimit(prisma, "test:burst", 5, 60)));
    expect(results.filter((r) => r.status === "fulfilled").length).toBe(5);
  });

  it("resets after the window", async () => {
    await hitRateLimit(prisma, "test:window", 1, 60);
    await expect(hitRateLimit(prisma, "test:window", 1, 60)).rejects.toThrow(/Too many/);
    await prisma.rateLimitBucket.update({ where: { key: "test:window" }, data: { resetAt: new Date(Date.now() - 1000) } });
    await expect(hitRateLimit(prisma, "test:window", 1, 60)).resolves.toBeUndefined();
  });
});

describe("database safety", () => {
  it("has row level security on every table in the public schema", async () => {
    const open = await prisma.$queryRaw<{ tablename: string }[]>`SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND NOT rowsecurity`;
    expect(open.map((t) => t.tablename)).toEqual([]);
  });

  it("the seed is idempotent and grants the expected roles", async () => {
    const roles = await prisma.role.findMany({ include: { permissions: { include: { permission: true } } } });
    expect(roles.length).toBe(9);
    expect(roles.find((r) => r.name === "SUPER_ADMIN")?.permissions.map((p) => p.permission.key)).toEqual(["*"]);
    expect(roles.find((r) => r.name === "TEAM_MEMBER")?.permissions.length).toBeGreaterThan(0);
  });
});
