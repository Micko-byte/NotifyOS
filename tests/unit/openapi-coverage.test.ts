import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const API_V1 = path.resolve(__dirname, "../../src/app/api/v1");
const spec = readFileSync(path.resolve(__dirname, "../../docs/api/openapi.yaml"), "utf8");

function routes(dir: string): { method: string; route: string }[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return routes(full);
    if (entry.name !== "route.ts") return [];
    const route = "/" + path.relative(API_V1, dir).split(path.sep).join("/").replace(/\[(\w+)\]/g, "{$1}");
    return [...readFileSync(full, "utf8").matchAll(/export\s+const\s+(GET|POST|PUT|PATCH|DELETE)\s*=/g)].map((m) => ({ method: m[1].toLowerCase(), route }));
  });
}

describe("OpenAPI document", () => {
  it.each(routes(API_V1).map((r) => [r.method, r.route]))("documents %s %s", (method, route) => {
    const start = spec.indexOf(`\n  ${route}:\n`);
    expect(start, "path missing from docs/api/openapi.yaml").toBeGreaterThan(-1);
    const rest = spec.slice(start + 1);
    const next = rest.slice(1).search(/\n  \/[^\n]*:\n/);
    const block = next === -1 ? rest : rest.slice(0, next + 1);
    expect(block).toContain(`\n    ${method}:\n`);
  });
});
