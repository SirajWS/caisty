import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["src/**/*.test.ts"],
    // DB.TEST.SAFETY.1: live PostgreSQL tests only against a declared disposable database.
    setupFiles: ["src/db/__tests__/pgTestTarget.setup.ts"],
  },
});
