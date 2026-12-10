import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Unit tests of pure modules: no chain, no database, no network. The fixtures under test/fixtures were fetched once.
    testTimeout: 30_000,
  },
});
