import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts"],
    exclude: [...configDefaults.exclude, "tests/web/**"],
    testTimeout: 20_000,
    hookTimeout: 30_000,
  },
});
