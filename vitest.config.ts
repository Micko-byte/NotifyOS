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
    // Generous, because a machine short of memory can be many times slower. These limits only catch hangs.
    testTimeout: 60000,
    hookTimeout: 60000,
  },
});
