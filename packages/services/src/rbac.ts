import { ADMIN_PERMISSIONS } from "./permissions";

export type AutonomyLevel = 1 | 2 | 3;
export type AuthUser = { id: string; roles: { name: string; permissions: string[] }[] };

/** Authorisation is derived from DB-backed roles loaded from the session — never from email comparison in the UI. */
export function hasPermission(user: AuthUser | null, permission: string): boolean {
  if (!user) return false;
  return user.roles.some((r) => r.permissions.includes("*") || r.permissions.includes(permission));
}

export function visibleModules(user: AuthUser | null, modules: { key: string; permission: string }[]) {
  return modules.filter((m) => hasPermission(user, m.permission));
}

export type AgentAction = { name: string; level: AutonomyLevel; amountKes?: number };

/** Agents act within the requesting user's permissions and their own autonomy ceiling. */
export function authoriseAgentAction(opts: {
  user: AuthUser; agentMaxLevel: AutonomyLevel; action: AgentAction;
  requiredPermission: string; approved: boolean;
}): { allowed: boolean; needsApproval: boolean; reason?: string } {
  const { user, agentMaxLevel, action, requiredPermission, approved } = opts;
  if (!hasPermission(user, requiredPermission)) return { allowed: false, needsApproval: false, reason: "User lacks permission" };
  if (action.level > agentMaxLevel) return { allowed: false, needsApproval: false, reason: "Exceeds agent autonomy level" };
  if (action.level === 3 && !approved) return { allowed: false, needsApproval: true, reason: "Level 3 requires approval" };
  return { allowed: true, needsApproval: false };
}

export function isSuperAdmin(user: AuthUser) {
  return user.roles.some((r) => r.name === "SUPER_ADMIN");
}

export function isAdminRole(roleName: string, rolePermissions: readonly string[] = []) {
  return roleName === "SUPER_ADMIN" || rolePermissions.some((p) => ADMIN_PERMISSIONS.includes(p));
}

/**
 * Only an existing Super Admin may grant or change admin roles. Anyone else needs users.manage and can
 * only hand out permissions they hold themselves, so granting a role can never widen their own reach.
 */
export function canAssignRole(actor: AuthUser, roleName: string, rolePermissions: readonly string[] = []) {
  if (isSuperAdmin(actor)) return true;
  if (isAdminRole(roleName, rolePermissions)) return false;
  return hasPermission(actor, "users.manage") && rolePermissions.every((p) => hasPermission(actor, p));
}
