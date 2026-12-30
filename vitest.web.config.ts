import { defineConfig } from "vitest/config";

// เทสต์กับเว็บที่ build แล้วจริงๆ จึงแยกจาก npm test ที่ต้องเร็ว
export default defineConfig({
  test: {
    include: ["tests/web/**/*.test.ts"],
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
