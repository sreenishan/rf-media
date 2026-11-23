/**
 * Applies Postgres migrations during the staging/production build.
 *
 * Neon's default DATABASE_URL goes through its connection pooler, where Prisma's migration advisory
 * lock can't be acquired reliably; builds then fail with P1002 ("Timed out trying to acquire a
 * postgres advisory lock"). Only one build deploys migrations at a time here, so the lock is
 * switched off. If a direct (non-pooled) URL is added later as DIRECT_URL, this can be removed.
 */
import { spawnSync } from "node:child_process";
import { readdirSync } from "node:fs";

// Escape hatch for shipping a fix while the database can't be reached (migrations always connect, even
// with nothing to apply). Set it for one production deployment only, naming the newest migration, which
// must already be applied:
//   vercel deploy --prod --build-env SKIP_DB_MIGRATIONS=<newest folder in prisma/postgres/migrations>
// Naming the folder means a value left behind can never skip a migration added later: the build stops.
const skip = process.env.SKIP_DB_MIGRATIONS;
if (skip) {
  const newest = readdirSync("prisma/postgres/migrations", { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name)
    .sort()
    .at(-1);
  if (skip !== newest) {
    console.error(`[migrate] SKIP_DB_MIGRATIONS is "${skip}", but the newest migration is "${newest}". Remove the setting so migrations run, or name the newest migration if it's already applied.`);
    process.exit(1);
  }
  console.warn(`[migrate] Skipping database migrations for this build: SKIP_DB_MIGRATIONS names the newest migration (${newest}), which must already be applied.`);
  process.exit(0);
}

const result = spawnSync("npx", ["prisma", "migrate", "deploy", "--schema", "prisma/postgres/schema.prisma"], {
  stdio: "inherit",
  shell: process.platform === "win32",
  env: { ...process.env, PRISMA_SCHEMA_DISABLE_ADVISORY_LOCK: "1" },
});
process.exit(result.status ?? 1);
