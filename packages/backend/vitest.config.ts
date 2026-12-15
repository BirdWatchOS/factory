// Tests run against Postgres in memory (PGlite, src/test/setup.ts): no server needed.
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    environment: "node",
    // Each test copies a migrated database; the first copy in a file migrates it.
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
