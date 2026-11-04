import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

// Same tests against next dev. React Strict Mode runs effects twice only in dev, which hides bugs from production runs.
// Stop any other dev server in this folder first, because Next.js allows one per project.
export default defineConfig({
  ...base,
  // A dev cache left by an earlier run sent the login page into a reload loop, so each run starts clean (see the command below).
  // Dev compiles each route on first use.
  timeout: 480000,
  expect: { timeout: 120000 },
  webServer: (base.webServer as NonNullable<Extract<typeof base.webServer, unknown[]>>).map((server, index) => (index === 1 ? { ...server, command: "node -e \"require('fs').rmSync('.next/dev',{recursive:true,force:true})\" && npx next dev -p 3100" } : server)),
});
