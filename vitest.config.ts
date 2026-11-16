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
      FEATURE_PUBLISHING_PLATFORMS: "linkedin,instagram,facebook",
      LINKEDIN_CLIENT_ID: "test-client",
      LINKEDIN_CLIENT_SECRET: "test-secret",
      META_APP_ID: "meta-test-app",
      META_APP_SECRET: "meta-test-secret",
      INSTAGRAM_CONFIG_ID: "987654321",
      // Facebook Pages connect through their own Facebook Login for Business configuration.
      FACEBOOK_CONFIG_ID: "555000111",
      X_CLIENT_ID: "x-test-client",
      X_CLIENT_SECRET: "x-test-secret",
    },
  },
  resolve: {
    alias: {
      "@": path.resolve(__dirname, "."),
      "server-only": path.resolve(__dirname, "tests/server-only-stub.ts"),
    },
  },
});
