import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";

const API_V1 = path.resolve(process.cwd(), "src/app/api/v1");
const ZERO_UUID = "00000000-0000-4000-8000-000000000000";

function securedRoutes(dir: string): { method: string; url: string }[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return securedRoutes(full);
    if (entry.name !== "route.ts") return [];
    const relative = path.relative(API_V1, path.dirname(full)).split(path.sep).join("/").replace(/\[\w+\]/g, ZERO_UUID);
    return [...readFileSync(full, "utf8").matchAll(/export\s+const\s+(GET|POST|PUT|PATCH|DELETE)\s*=\s*secured\(/g)]
      .map((match) => ({ method: match[1], url: `/api/v1/${relative}` }));
  });
}

const routes = securedRoutes(API_V1);

test("the route list was discovered", () => expect(routes.length).toBeGreaterThan(10));

for (const { method, url } of routes) {
  test(`${method} ${url} refuses anonymous callers`, async ({ request }) => {
    const response = await request.fetch(url, { method, data: method === "GET" ? undefined : {}, headers: { Origin: "http://localhost:3100" } });
    expect(response.status()).toBe(401);
  });
}

test("cross-site writes are refused before anything else happens", async ({ request }) => {
  const response = await request.post("/api/v1/invitations/accept", {
    data: { token: "x".repeat(43), password: "a-long-test-password" },
    headers: { Origin: "https://evil.example" },
  });
  expect(response.status()).toBe(403);
});

test("public routes validate their input and do not leak internals", async ({ request }) => {
  const bad = await request.post("/api/v1/invitations/accept", { data: { token: "short" }, headers: { Origin: "http://localhost:3100" } });
  expect(bad.status()).toBe(422);
  const health = await request.get("/api/v1/health");
  expect(await health.json()).toEqual({ data: { status: "ok" } });
  expect(health.headers()["x-powered-by"]).toBeUndefined();
  expect(health.headers()["x-frame-options"]).toBe("DENY");
});
