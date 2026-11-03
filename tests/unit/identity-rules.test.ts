import { afterEach, describe, expect, it } from "vitest";
import { randomBytes } from "node:crypto";
import { hashPassword } from "../../packages/services/src/identity";
import { canAssignRole, isAdminRole } from "../../packages/services/src/rbac";
import { decryptSecret, encryptSecret } from "../../packages/services/src/secrets";
import { AppError } from "../../packages/services/src/errors";
import { ROLE_PERMISSIONS } from "../../packages/services/src/permissions";

const superAdmin = { id: "1", roles: [{ name: "SUPER_ADMIN", permissions: ["*"] }] };
const founder = { id: "2", roles: [{ name: "FOUNDER_DIRECTOR", permissions: ["users.manage", "crm.read", "crm.write"] }] };

describe("role assignment", () => {
  it("treats any role holding * or users.manage as an admin role", () => {
    expect(isAdminRole("SUPER_ADMIN")).toBe(true);
    expect(isAdminRole("FOUNDER_DIRECTOR", ["users.manage"])).toBe(true);
    expect(isAdminRole("CUSTOM", ["*"])).toBe(true);
    expect(isAdminRole("FINANCE", ["finance.read"])).toBe(false);
  });

  it("only a Super Admin can grant admin roles", () => {
    expect(canAssignRole(superAdmin, "FOUNDER_DIRECTOR", ["users.manage"])).toBe(true);
    expect(canAssignRole(founder, "FOUNDER_DIRECTOR", ["users.manage"])).toBe(false);
    expect(canAssignRole(founder, "SUPER_ADMIN")).toBe(false);
  });

  it("stops a users.manage holder granting permissions they lack", () => {
    expect(canAssignRole(founder, "BD", ["crm.read"])).toBe(true);
    expect(canAssignRole(founder, "HR", ["hr.read"])).toBe(false);
  });

  it("keeps HR permissions away from every role except HR and Super Admin", () => {
    for (const [role, permissions] of Object.entries(ROLE_PERMISSIONS)) {
      if (role === "HR" || role === "SUPER_ADMIN") continue;
      expect(permissions.some((p) => p.startsWith("hr.")), role).toBe(false);
    }
  });
});

describe("passwords", () => {
  it("hashes with Argon2id at the configured cost", async () => {
    expect(await hashPassword("correct horse battery")).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/);
  });
});

describe("secret encryption", () => {
  const original = process.env.ENCRYPTION_KEY;
  afterEach(() => { process.env.ENCRYPTION_KEY = original; });

  it("round-trips and does not contain the plaintext", () => {
    process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
    const stored = encryptSecret("JBSWY3DPEHPK3PXP");
    expect(stored).not.toContain("JBSWY3DPEHPK3PXP");
    expect(decryptSecret(stored)).toBe("JBSWY3DPEHPK3PXP");
  });

  it("detects tampering", () => {
    process.env.ENCRYPTION_KEY = randomBytes(32).toString("base64");
    const parts = encryptSecret("secret").split(".");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decryptSecret(parts.join("."))).toThrow();
  });

  it("refuses a short key with a message naming the variable but not its value", () => {
    process.env.ENCRYPTION_KEY = "short-key-1234";
    let error: unknown;
    try { encryptSecret("secret"); } catch (e) { error = e; }
    expect(error).toBeInstanceOf(AppError);
    expect((error as AppError).code).toBe("not_configured");
    expect((error as AppError).message).toContain("ENCRYPTION_KEY");
    expect((error as AppError).message).not.toContain("short-key-1234");
  });
});
