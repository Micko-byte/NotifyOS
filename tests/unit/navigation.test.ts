import { describe, expect, it } from "vitest";
import { activeNavItem, NAV_ITEMS, visibleNavKeys } from "../../src/lib/navigation";
import { PERMISSIONS, ROLE_PERMISSIONS } from "../../packages/services/src/permissions";

const userWith = (role: keyof typeof ROLE_PERMISSIONS) => ({ id: "1", roles: [{ name: role, permissions: [...ROLE_PERMISSIONS[role]] }] });

describe("navigation", () => {
  it("every item uses a real permission, and hrefs and keys are unique", () => {
    for (const item of NAV_ITEMS) {
      if (item.permission !== "authenticated") expect(PERMISSIONS as readonly string[]).toContain(item.permission);
    }
    expect(new Set(NAV_ITEMS.map((i) => i.href)).size).toBe(NAV_ITEMS.length);
    expect(new Set(NAV_ITEMS.map((i) => i.key)).size).toBe(NAV_ITEMS.length);
  });

  it("every unbuilt module says what is planned", () => {
    for (const item of NAV_ITEMS.filter((i) => !i.built)) expect(item.planned.length, item.key).toBeGreaterThan(0);
  });

  it("Super Admin sees everything", () => {
    expect(visibleNavKeys(userWith("SUPER_ADMIN")).length).toBe(NAV_ITEMS.length);
  });

  it("People is visible only to HR and Super Admin", () => {
    for (const role of Object.keys(ROLE_PERMISSIONS) as (keyof typeof ROLE_PERMISSIONS)[]) {
      expect(visibleNavKeys(userWith(role)).includes("people"), role).toBe(role === "HR" || role === "SUPER_ADMIN");
    }
  });

  it("a role with no permissions still has Home and nothing else", () => {
    expect(visibleNavKeys(userWith("AI_SERVICE"))).toEqual(["home"]);
  });

  it("highlights the right item for nested paths", () => {
    expect(activeNavItem("/")?.key).toBe("home");
    expect(activeNavItem("/admin/users")?.key).toBe("users");
    expect(activeNavItem("/crm/organisations/123")?.key).toBe("crm");
    expect(activeNavItem("/account")).toBeUndefined();
  });
});
