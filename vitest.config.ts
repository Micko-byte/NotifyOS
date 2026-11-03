import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  resolve: {
    alias: {
      "@services": path.resolve(__dirname, "packages/services/src"),
      "@": path.resolve(__dirname, "src"),
    },
  },
  test: {
    include: ["tests/unit/**/*.test.ts", "tests/integration/**/*.test.ts"],
    // Integration files share one database, so they must not run concurrently.
    fileParallelism: false,
    testTimeout: 20000,
  },
});
