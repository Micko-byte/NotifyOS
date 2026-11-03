/** Central permission catalogue. Roles and grants live in the database; this is what the seed writes. */
export const PERMISSIONS = [
  "dashboard.read",
  "crm.read", "crm.write",
  "sales.read", "sales.write",
  "finance.read", "finance.write", "finance.approve",
  "projects.read", "projects.write",
  "marketing.read", "marketing.write",
  "partnerships.read", "partnerships.write",
  "hr.read", "hr.write", "hr.sensitive",
  "documents.read", "documents.write", "documents.approve",
  "tasks.read", "tasks.write",
  "agents.use", "agents.manage",
  "workflows.manage",
  "approvals.decide",
  "users.manage",
  "integrations.manage",
  "audit.read",
  "settings.manage",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

export const ROLES = [
  "SUPER_ADMIN", "FOUNDER_DIRECTOR", "BUSINESS_DEVELOPMENT", "FINANCE",
  "PROJECT_MANAGER", "MARKETING", "HR", "TEAM_MEMBER", "AI_SERVICE",
] as const;

/** SUPER_ADMIN holds "*". HR data is granted only to HR; founders must be given it explicitly. */
export const ROLE_PERMISSIONS: Record<(typeof ROLES)[number], readonly (Permission | "*")[]> = {
  SUPER_ADMIN: ["*"],
  FOUNDER_DIRECTOR: PERMISSIONS.filter((p) => !p.startsWith("hr.")),
  BUSINESS_DEVELOPMENT: ["dashboard.read", "crm.read", "crm.write", "sales.read", "sales.write", "partnerships.read", "partnerships.write", "documents.read", "tasks.read", "tasks.write", "agents.use"],
  FINANCE: ["dashboard.read", "finance.read", "finance.write", "finance.approve", "crm.read", "sales.read", "projects.read", "documents.read", "tasks.read", "tasks.write", "agents.use", "approvals.decide"],
  PROJECT_MANAGER: ["dashboard.read", "projects.read", "projects.write", "crm.read", "documents.read", "documents.write", "tasks.read", "tasks.write", "agents.use"],
  MARKETING: ["dashboard.read", "marketing.read", "marketing.write", "crm.read", "documents.read", "documents.write", "tasks.read", "tasks.write", "agents.use"],
  HR: ["hr.read", "hr.write", "hr.sensitive", "documents.read", "tasks.read", "tasks.write"],
  TEAM_MEMBER: ["projects.read", "documents.read", "tasks.read", "tasks.write"],
  AI_SERVICE: [],
};

/** Holding any of these makes a role an admin role, which only a Super Admin may grant or change. */
export const ADMIN_PERMISSIONS: readonly string[] = ["*", "users.manage"];
