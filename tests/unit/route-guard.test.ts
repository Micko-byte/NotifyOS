import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const API_ROOT = path.resolve(__dirname, "../../src/app/api");

function routeFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    return entry.isDirectory() ? routeFiles(full) : entry.name === "route.ts" ? [full] : [];
  });
}

// Auth.js implements its own endpoints; everything else has to go through the guard.
const EXEMPT = new Set([path.join(API_ROOT, "auth", "[...nextauth]", "route.ts")]);
const ALLOWED_PUBLIC = new Set(["health", path.join("invitations", "accept"), path.join("webhooks", "paystack"), path.join("webhooks", "mpesa", "[token]")]);

describe("route guard coverage", () => {
  const files = routeFiles(API_ROOT).filter((f) => !EXEMPT.has(f));

  it("finds the route handlers", () => expect(files.length).toBeGreaterThan(10));

  it.each(files.map((f) => [path.relative(API_ROOT, f), f]))("%s only exports guarded handlers", (_name, file) => {
    const source = readFileSync(file, "utf8");
    expect(source, "no bare function handlers").not.toMatch(/export\s+(async\s+)?function\s+(GET|POST|PUT|PATCH|DELETE)/);
    expect(source, "no re-exported handlers").not.toMatch(/export\s*\{[^}]*\b(GET|POST|PUT|PATCH|DELETE)\b/);
    const handlers = [...source.matchAll(/export\s+const\s+(GET|POST|PUT|PATCH|DELETE)\s*=\s*(\w+)\(/g)];
    expect(handlers.length).toBeGreaterThan(0);
    for (const match of handlers) expect(["secured", "publicRoute"]).toContain(match[2]);
    if (handlers.some((match) => match[2] === "publicRoute")) {
      const route = path.relative(path.join(API_ROOT, "v1"), path.dirname(file));
      expect(ALLOWED_PUBLIC.has(route), `${route} is public but not on the allowlist`).toBe(true);
    }
  });
});
