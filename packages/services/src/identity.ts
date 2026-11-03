import { createHash, randomBytes } from "node:crypto";
import { hash, verify } from "@node-rs/argon2";
import { generateSecret, generateURI, verify as verifyTotp } from "otplib";
import type { InvitationPurpose, Prisma, PrismaClient, UserStatus } from "@prisma/client";
import { audit } from "./audit";
import { AppError, badRequest, conflict, forbidden, notFound } from "./errors";
import { notify } from "./notifications";
import { clearRateLimit, hitRateLimit } from "./rate-limit";
import { canAssignRole, isAdminRole, isSuperAdmin, type AuthUser } from "./rbac";
import { decryptSecret, encryptSecret } from "./secrets";

const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const RESET_TTL_MS = 24 * 60 * 60 * 1000;
const MIN_PASSWORD_LENGTH = 12;
// OWASP minimum recommendation. Argon2id is the library default; tests/unit/identity-rules.test.ts pins it.
const ARGON2 = { memoryCost: 19456, timeCost: 2, parallelism: 1 };

const withRoles = {
  roles: { include: { role: { include: { permissions: { include: { permission: true } } } } } },
} satisfies Prisma.UserInclude;
type UserWithRoles = Prisma.UserGetPayload<{ include: typeof withRoles }>;

export type SessionUser = AuthUser & { email: string; name: string | null; mfaEnabled: boolean };

export const normaliseEmail = (email: string) => email.trim().toLowerCase();
const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

function rolesOf(user: UserWithRoles): AuthUser["roles"] {
  return user.roles.map((r) => ({ name: r.role.name, permissions: r.role.permissions.map((p) => p.permission.key) }));
}

function holdsAdminRole(user: UserWithRoles) {
  return rolesOf(user).some((r) => isAdminRole(r.name, r.permissions));
}

/** Non-Super-Admins cannot act on anyone holding an admin role, otherwise they could take over that account. */
function assertCanManageTarget(actor: AuthUser, target: UserWithRoles) {
  if (holdsAdminRole(target) && !isSuperAdmin(actor)) throw forbidden("Only a Super Admin can change an admin account");
}

async function assertNotLastSuperAdmin(tx: Prisma.TransactionClient, userId: string) {
  // Serialises concurrent demotions so two Super Admins cannot remove each other at the same moment.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(727001)`;
  const others = await tx.userRole.count({
    where: { role: { name: "SUPER_ADMIN" }, userId: { not: userId }, user: { status: { not: "SUSPENDED" } } },
  });
  if (others === 0) throw conflict("This is the last Super Admin and cannot be removed");
}

export function assertPasswordPolicy(password: string) {
  if (password.length < MIN_PASSWORD_LENGTH) throw badRequest(`Password must be at least ${MIN_PASSWORD_LENGTH} characters`);
}

export const hashPassword = (password: string) => hash(password, ARGON2);

// ---- Sessions ------------------------------------------------------------------------------------------------

/** Roles are re-read from the database on every request, so a role change or suspension applies immediately. */
export async function loadSessionUser(db: PrismaClient, userId: string, sessionVersion: number): Promise<SessionUser | null> {
  const user = await db.user.findUnique({ where: { id: userId }, include: withRoles });
  if (!user || user.status !== "ACTIVE" || user.sessionVersion !== sessionVersion) return null;
  return { id: user.id, email: user.email, name: user.name, mfaEnabled: !!user.mfaEnabledAt, roles: rolesOf(user) };
}

export class LoginError extends Error {
  constructor(public code: "invalid" | "mfa_required" | "mfa_invalid" | "rate_limited") {
    super(code);
  }
}

// Verified against when the account has no password, so unknown emails take as long as wrong passwords.
let dummyHash: Promise<string> | undefined;

export async function authenticateCredentials(db: PrismaClient, input: { email: string; password: string; totp?: string; ip: string }) {
  const email = normaliseEmail(input.email);
  const buckets: [string, number][] = [[`login:pair:${email}:${input.ip}`, 10], [`login:email:${email}`, 50], [`login:ip:${input.ip}`, 200]];
  try {
    for (const [key, limit] of buckets) await hitRateLimit(db, key, limit, 15 * 60);
  } catch (error) {
    if (error instanceof AppError && error.code === "rate_limited") throw new LoginError("rate_limited");
    throw error;
  }

  const user = await db.user.findUnique({ where: { email } });
  dummyHash ??= hashPassword(randomBytes(16).toString("hex"));
  const passwordOk = await verify(user?.passwordHash ?? await dummyHash, input.password);

  const fail = async (code: "invalid" | "mfa_required" | "mfa_invalid") => {
    if (code !== "mfa_required") {
      await audit(db, { actorId: user?.id, action: "auth.login_failed", entity: "User", entityId: user?.id, meta: { email, reason: code, ip: input.ip } });
    }
    return new LoginError(code);
  };

  if (!user || !user.passwordHash || !passwordOk || user.status !== "ACTIVE") throw await fail("invalid");

  if (user.mfaEnabledAt) {
    if (!input.totp) throw await fail("mfa_required");
    const check = await verifyTotp({ secret: decryptSecret(user.mfaSecret!), token: input.totp, epochTolerance: 30 }).catch(() => ({ valid: false }));
    if (!check.valid) throw await fail("mfa_invalid");
  }

  await clearRateLimit(db, buckets[0][0]);
  await db.user.update({ where: { id: user.id }, data: { lastLoginAt: new Date() } });
  await audit(db, { actorId: user.id, action: "auth.login", entity: "User", entityId: user.id, meta: { method: "password", ip: input.ip } });
  return { id: user.id, email: user.email, name: user.name, sessionVersion: user.sessionVersion };
}

/**
 * Google sign-in never creates an account. It works only for an active user, or an invited one whose invitation
 * is still live. Seeded Super Admins have no invitation row and are already authorised by the seed.
 */
export async function authorizeGoogleSignIn(db: PrismaClient, input: { email: string; emailVerified: boolean; name?: string | null; ip?: string }) {
  const email = normaliseEmail(input.email);
  const deny = async (reason: string, userId?: string) => {
    await audit(db, { actorId: userId, action: "auth.login_failed", entity: "User", entityId: userId, meta: { email, reason, method: "google" } });
    return null;
  };
  if (!input.emailVerified) return deny("email_unverified");

  const user = await db.user.findUnique({ where: { email }, include: { invitations: { where: { purpose: "ACCOUNT_SETUP" } } } });
  if (!user) return deny("not_invited");
  if (user.status === "SUSPENDED") return deny("suspended", user.id);
  if (user.status === "INVITED" && user.invitations.length > 0) {
    const live = user.invitations.some((i) => !i.acceptedAt && !i.revokedAt && i.expiresAt > new Date());
    if (!live) return deny("invitation_expired", user.id);
  }

  return db.$transaction(async (tx) => {
    const activated = user.status === "INVITED";
    if (activated) {
      await tx.invitation.updateMany({ where: { userId: user.id, acceptedAt: null, revokedAt: null, purpose: "ACCOUNT_SETUP" }, data: { acceptedAt: new Date() } });
    }
    const updated = await tx.user.update({
      where: { id: user.id },
      data: { status: "ACTIVE", lastLoginAt: new Date(), name: user.name ?? input.name ?? null },
    });
    await audit(tx, { actorId: user.id, action: "auth.login", entity: "User", entityId: user.id, meta: { method: "google", activated } });
    return { id: updated.id, email: updated.email, name: updated.name, sessionVersion: updated.sessionVersion };
  });
}

// ---- Invitations ---------------------------------------------------------------------------------------------

async function issueToken(tx: Prisma.TransactionClient, userId: string, invitedById: string | null, purpose: InvitationPurpose, ttlMs: number) {
  await tx.invitation.updateMany({ where: { userId, purpose, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
  const token = randomBytes(32).toString("base64url");
  const invitation = await tx.invitation.create({
    data: { userId, invitedById, purpose, tokenHash: hashToken(token), expiresAt: new Date(Date.now() + ttlMs) },
  });
  return { id: invitation.id, token, expiresAt: invitation.expiresAt };
}

export async function createInvitation(db: PrismaClient, actor: AuthUser, input: { email: string; name?: string; roleNames: string[] }) {
  const email = normaliseEmail(input.email);
  const roles = await db.role.findMany({ where: { name: { in: input.roleNames } }, include: { permissions: { include: { permission: true } } } });
  if (roles.length !== new Set(input.roleNames).size) throw badRequest("Unknown role");
  for (const role of roles) {
    if (!canAssignRole(actor, role.name, role.permissions.map((p) => p.permission.key))) throw forbidden(`You cannot grant the ${role.name} role`);
  }

  const existing = await db.user.findUnique({ where: { email }, include: withRoles });
  if (existing && existing.status !== "INVITED") throw conflict("This user already has an account");
  if (existing) assertCanManageTarget(actor, existing);

  return db.$transaction(async (tx) => {
    const user = existing ?? await tx.user.create({ data: { email, name: input.name } });
    if (existing) await tx.userRole.deleteMany({ where: { userId: user.id } });
    await tx.userRole.createMany({ data: roles.map((r) => ({ userId: user.id, roleId: r.id })) });
    const issued = await issueToken(tx, user.id, actor.id, "ACCOUNT_SETUP", INVITE_TTL_MS);
    await audit(tx, { actorId: actor.id, action: "invitation.create", entity: "Invitation", entityId: issued.id, meta: { email, roles: input.roleNames } });
    return { ...issued, userId: user.id, email };
  });
}

/** Operator bootstrap for seeded accounts: run from the server shell, before anyone can sign in to invite others. */
export async function createBootstrapInvitation(db: PrismaClient, emailInput: string) {
  const email = normaliseEmail(emailInput);
  const user = await db.user.findUnique({ where: { email } });
  if (!user) throw notFound("No seeded user with that email");
  if (user.status !== "INVITED") throw conflict("This user has already activated their account");
  return db.$transaction(async (tx) => {
    const issued = await issueToken(tx, user.id, null, "ACCOUNT_SETUP", INVITE_TTL_MS);
    await audit(tx, { action: "invitation.bootstrap", entity: "Invitation", entityId: issued.id, meta: { email } });
    return issued;
  });
}

export async function createPasswordReset(db: PrismaClient, actor: AuthUser, userId: string) {
  const target = await db.user.findUnique({ where: { id: userId }, include: withRoles });
  if (!target) throw notFound("User not found");
  assertCanManageTarget(actor, target);
  if (target.status !== "ACTIVE") throw conflict("Only active users can be sent a password reset");
  return db.$transaction(async (tx) => {
    const issued = await issueToken(tx, target.id, actor.id, "PASSWORD_RESET", RESET_TTL_MS);
    await audit(tx, { actorId: actor.id, action: "user.password_reset_issued", entity: "User", entityId: target.id });
    return issued;
  });
}

export async function acceptInvitation(db: PrismaClient, input: { token: string; password: string; name?: string }) {
  assertPasswordPolicy(input.password);
  const passwordHash = await hashPassword(input.password);
  return db.$transaction(async (tx) => {
    const invitation = await tx.invitation.findUnique({ where: { tokenHash: hashToken(input.token) }, include: { user: true } });
    const invalid = badRequest("This link is invalid or has expired. Ask an administrator for a new one.");
    if (!invitation || invitation.acceptedAt || invitation.revokedAt || invitation.expiresAt <= new Date()) throw invalid;
    if (invitation.user.status === "SUSPENDED") throw invalid;
    // The guarded update makes the token single-use even if two requests race.
    const claimed = await tx.invitation.updateMany({ where: { id: invitation.id, acceptedAt: null }, data: { acceptedAt: new Date() } });
    if (claimed.count !== 1) throw invalid;
    const user = await tx.user.update({
      where: { id: invitation.userId },
      data: { passwordHash, status: "ACTIVE", name: input.name ?? invitation.user.name, sessionVersion: { increment: 1 } },
    });
    await audit(tx, { actorId: user.id, action: `invitation.accept.${invitation.purpose.toLowerCase()}`, entity: "Invitation", entityId: invitation.id });
    if (invitation.invitedById && invitation.purpose === "ACCOUNT_SETUP") {
      await notify(tx, { userId: invitation.invitedById, title: `${user.name ?? user.email} joined Notify OS`, body: "Their invitation was accepted.", href: "/admin/users" });
    }
    return { email: user.email };
  });
}

export async function listInvitations(db: PrismaClient) {
  const rows = await db.invitation.findMany({
    orderBy: { createdAt: "desc" }, take: 200,
    select: { id: true, purpose: true, expiresAt: true, acceptedAt: true, revokedAt: true, createdAt: true, user: { select: { id: true, email: true } } },
  });
  return rows;
}

export async function revokeInvitation(db: PrismaClient, actor: AuthUser, id: string) {
  const invitation = await db.invitation.findUnique({ where: { id }, include: { user: { include: withRoles } } });
  if (!invitation) throw notFound("Invitation not found");
  assertCanManageTarget(actor, invitation.user);
  if (invitation.acceptedAt) throw conflict("This invitation has already been used");
  await db.$transaction(async (tx) => {
    await tx.invitation.update({ where: { id }, data: { revokedAt: new Date() } });
    await audit(tx, { actorId: actor.id, action: "invitation.revoke", entity: "Invitation", entityId: id });
  });
}

// ---- Users ---------------------------------------------------------------------------------------------------

export async function listUsers(db: PrismaClient) {
  const users = await db.user.findMany({ orderBy: { email: "asc" }, include: { roles: { include: { role: true } } } });
  return users.map((u) => ({
    id: u.id, email: u.email, name: u.name, status: u.status, mfaEnabled: !!u.mfaEnabledAt, lastLoginAt: u.lastLoginAt,
    roles: u.roles.map((r) => r.role.name),
  }));
}

export async function listRoles(db: PrismaClient) {
  const roles = await db.role.findMany({ orderBy: { name: "asc" }, include: { permissions: { include: { permission: true } } } });
  return roles.map((r) => ({ id: r.id, name: r.name, permissions: r.permissions.map((p) => p.permission.key) }));
}

export async function setUserRoles(db: PrismaClient, actor: AuthUser, userId: string, roleNames: string[]) {
  const target = await db.user.findUnique({ where: { id: userId }, include: withRoles });
  if (!target) throw notFound("User not found");
  assertCanManageTarget(actor, target);

  const wanted = await db.role.findMany({ where: { name: { in: roleNames } }, include: { permissions: { include: { permission: true } } } });
  if (wanted.length !== new Set(roleNames).size) throw badRequest("Unknown role");
  const current = new Set(target.roles.map((r) => r.role.name));
  const added = wanted.filter((r) => !current.has(r.name));
  const removed = [...current].filter((name) => !roleNames.includes(name));
  for (const role of added) {
    if (!canAssignRole(actor, role.name, role.permissions.map((p) => p.permission.key))) throw forbidden(`You cannot grant the ${role.name} role`);
  }

  await db.$transaction(async (tx) => {
    if (removed.includes("SUPER_ADMIN")) await assertNotLastSuperAdmin(tx, userId);
    await tx.userRole.deleteMany({ where: { userId, role: { name: { in: removed } } } });
    await tx.userRole.createMany({ data: added.map((r) => ({ userId, roleId: r.id })) });
    await audit(tx, { actorId: actor.id, action: "user.roles_change", entity: "User", entityId: userId, meta: { added: added.map((r) => r.name), removed } });
    if (actor.id !== userId && (added.length > 0 || removed.length > 0)) {
      await notify(tx, { userId, title: "Your roles changed", body: `Your roles are now: ${roleNames.join(", ") || "none"}.` });
    }
  });
}

export async function setUserStatus(db: PrismaClient, actor: AuthUser, userId: string, status: Extract<UserStatus, "ACTIVE" | "SUSPENDED">) {
  const target = await db.user.findUnique({ where: { id: userId }, include: withRoles });
  if (!target) throw notFound("User not found");
  assertCanManageTarget(actor, target);
  if (actor.id === userId) throw forbidden("You cannot change your own status");
  if (status === "ACTIVE" && !target.passwordHash && target.lastLoginAt === null) throw conflict("This user has not accepted their invitation yet");

  await db.$transaction(async (tx) => {
    if (status === "SUSPENDED" && target.roles.some((r) => r.role.name === "SUPER_ADMIN")) await assertNotLastSuperAdmin(tx, userId);
    await tx.user.update({ where: { id: userId }, data: { status, sessionVersion: { increment: 1 } } });
    await tx.invitation.updateMany({ where: { userId, acceptedAt: null, revokedAt: null }, data: { revokedAt: new Date() } });
    await audit(tx, { actorId: actor.id, action: "user.status_change", entity: "User", entityId: userId, meta: { from: target.status, to: status } });
  });
}

export async function changeOwnPassword(db: PrismaClient, userId: string, input: { currentPassword?: string; newPassword: string }) {
  assertPasswordPolicy(input.newPassword);
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (user.passwordHash && !(input.currentPassword && await verify(user.passwordHash, input.currentPassword))) {
    throw badRequest("Current password is incorrect");
  }
  const passwordHash = await hashPassword(input.newPassword);
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { passwordHash, sessionVersion: { increment: 1 } } });
    await audit(tx, { actorId: userId, action: "user.password_change", entity: "User", entityId: userId });
  });
}

// ---- MFA -----------------------------------------------------------------------------------------------------

export async function beginMfaEnrollment(db: PrismaClient, userId: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (user.mfaEnabledAt) throw conflict("MFA is already enabled");
  const secret = generateSecret();
  await db.user.update({ where: { id: userId }, data: { mfaSecret: encryptSecret(secret) } });
  return { secret, uri: generateURI({ issuer: "Notify OS", label: user.email, secret }) };
}

async function checkMfaCode(storedSecret: string | null, code: string) {
  if (!storedSecret) return false;
  const result = await verifyTotp({ secret: decryptSecret(storedSecret), token: code, epochTolerance: 30 }).catch(() => ({ valid: false }));
  return result.valid;
}

export async function confirmMfaEnrollment(db: PrismaClient, userId: string, code: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (user.mfaEnabledAt) throw conflict("MFA is already enabled");
  if (!await checkMfaCode(user.mfaSecret, code)) throw badRequest("That code is not correct");
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { mfaEnabledAt: new Date() } });
    await audit(tx, { actorId: userId, action: "user.mfa_enable", entity: "User", entityId: userId });
  });
}

export async function disableOwnMfa(db: PrismaClient, userId: string, code: string) {
  const user = await db.user.findUniqueOrThrow({ where: { id: userId } });
  if (!user.mfaEnabledAt) throw conflict("MFA is not enabled");
  if (!await checkMfaCode(user.mfaSecret, code)) throw badRequest("That code is not correct");
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { mfaEnabledAt: null, mfaSecret: null } });
    await audit(tx, { actorId: userId, action: "user.mfa_disable", entity: "User", entityId: userId });
  });
}

/** Recovery path for a lost authenticator. */
export async function resetUserMfa(db: PrismaClient, actor: AuthUser, userId: string) {
  const target = await db.user.findUnique({ where: { id: userId }, include: withRoles });
  if (!target) throw notFound("User not found");
  assertCanManageTarget(actor, target);
  await db.$transaction(async (tx) => {
    await tx.user.update({ where: { id: userId }, data: { mfaEnabledAt: null, mfaSecret: null, sessionVersion: { increment: 1 } } });
    await audit(tx, { actorId: actor.id, action: "user.mfa_reset", entity: "User", entityId: userId });
  });
}

export async function listAuditLogs(db: PrismaClient, input: { take: number; skip?: number; entity?: string; action?: string }) {
  return db.auditLog.findMany({
    where: { entity: input.entity, action: input.action },
    orderBy: { createdAt: "desc" }, take: input.take, skip: input.skip,
    select: { id: true, action: true, entity: true, entityId: true, meta: true, createdAt: true, actor: { select: { id: true, email: true } } },
  });
}
