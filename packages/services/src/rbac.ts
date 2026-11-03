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

/** Only an existing Super Admin may grant or change the Super Admin role. */
export function canAssignRole(actor: AuthUser, roleName: string) {
  if (roleName === "SUPER_ADMIN") return actor.roles.some((r) => r.name === "SUPER_ADMIN");
  return hasPermission(actor, "users.manage");
}
