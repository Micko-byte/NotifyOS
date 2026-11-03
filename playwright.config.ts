import { defineConfig, devices } from "@playwright/test";

const PORT = 3100;

export default defineConfig({
  testDir: "tests/e2e",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 90000,
  expect: { timeout: 15000 },
  reporter: [["list"]],
  globalSetup: "./tests/e2e/global-setup.ts",
  use: { baseURL: `http://localhost:${PORT}`, trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: {
    // The standalone server is what production runs, so this also proves native modules and Prisma are bundled.
    command: "npx next build && node scripts/prepare-standalone.mjs && node .next/standalone/server.js",
    env: { PORT: String(PORT), HOSTNAME: "localhost" },
    url: `http://localhost:${PORT}/api/v1/health`,
    // A production build can take several minutes on a machine short of memory.
    timeout: 600000,
    reuseExistingServer: false,
    stdout: "ignore",
    stderr: "pipe",
  },
});
