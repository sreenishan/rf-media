/**
 * Applies Postgres migrations during the staging/production build.
 *
 * Neon's default DATABASE_URL goes through its connection pooler, where Prisma's migration advisory
 * lock can't be acquired reliably; builds then fail with P1002 ("Timed out trying to acquire a
 * postgres advisory lock"). Only one build deploys migrations at a time here, so the lock is
 * switched off. If a direct (non-pooled) URL is added later as DIRECT_URL, this can be removed.
 */
import { spawnSync } from "node:child_process";

const result = spawnSync("npx", ["prisma", "migrate", "deploy", "--schema", "prisma/postgres/schema.prisma"], {
  stdio: "inherit",
  shell: process.platform === "win32",
  env: { ...process.env, PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK: "1" },
});
process.exit(result.status ?? 1);
