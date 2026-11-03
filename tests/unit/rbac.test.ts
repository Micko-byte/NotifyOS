import { describe, it, expect } from "vitest";
import { hasPermission, authoriseAgentAction, canAssignRole } from "../../packages/services/src/rbac";

const admin = { id: "1", roles: [{ name: "SUPER_ADMIN", permissions: ["*"] }] };
const fin = { id: "2", roles: [{ name: "FINANCE", permissions: ["finance.read", "finance.write"] }] };
const pm = { id: "3", roles: [{ name: "PROJECT_MANAGER", permissions: ["projects.read", "users.manage"] }] };
describe("rbac", () => {
  it("enforces permissions", () => {
    expect(hasPermission(admin, "anything")).toBe(true);
    expect(hasPermission(fin, "finance.read")).toBe(true);
    expect(hasPermission(fin, "hr.read")).toBe(false);
    expect(hasPermission(null, "finance.read")).toBe(false);
  });
  it("only super admins can grant super admin", () => {
    expect(canAssignRole(admin, "SUPER_ADMIN")).toBe(true);
    expect(canAssignRole(pm, "SUPER_ADMIN")).toBe(false);
  });
  it("agent level 3 requires approval; agents never exceed user permissions", () => {
    const base = { user: fin, agentMaxLevel: 3 as const, requiredPermission: "finance.write" };
    expect(authoriseAgentAction({ ...base, action: { name: "issue_invoice", level: 3 }, approved: false }).needsApproval).toBe(true);
    expect(authoriseAgentAction({ ...base, action: { name: "issue_invoice", level: 3 }, approved: true }).allowed).toBe(true);
    expect(authoriseAgentAction({ ...base, user: pm, action: { name: "x", level: 1 }, approved: true }).allowed).toBe(false);
    expect(authoriseAgentAction({ ...base, agentMaxLevel: 2, action: { name: "x", level: 3 }, approved: true }).allowed).toBe(false);
  });
});
