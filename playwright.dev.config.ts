import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

// Same tests against next dev. React Strict Mode runs effects twice only in dev, which hides bugs from production runs.
// Stop any other dev server in this folder first, because Next.js allows one per project.
export default defineConfig({
  ...base,
  // Dev compiles each route on first use.
  timeout: 180000,
  expect: { timeout: 45000 },
  webServer: { ...base.webServer, command: "npx next dev -p 3100" } as typeof base.webServer,
});
