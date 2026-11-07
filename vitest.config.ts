import { defineConfig } from "vitest/config";
import path from "node:path";

export default defineConfig({
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globalSetup: ["tests/global-setup.ts"],
    fileParallelism: false,
    env: {
      // Set TEST_DATABASE_URL + TEST_PRISMA_SCHEMA to run the suite against PostgreSQL (CI does).
      DATABASE_URL: process.env.TEST_DATABASE_URL ?? "file:./test.db",
      ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
      APP_ENV: "local",
      APP_URL: "http://localhost:3000",
      FEATURE_PUBLISHING_PLATFORMS: "linkedin,instagram",
      LINKEDIN_CLIENT_ID: "test-client",
      LINKEDIN_CLIENT_SECRET: "test-secret",
      INSTAGRAM_APP_ID: "ig-test-app",
      INSTAGRAM_APP_SECRET: "ig-test-secret",
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
      "server-only": path.resolve(__dirname, "tests/server-only-stub.ts"),
    },
  },
});
