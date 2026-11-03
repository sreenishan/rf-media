import { execSync } from "node:child_process";
import { rmSync } from "node:fs";

// Fresh database for integration tests: a throwaway SQLite file by default, or the PostgreSQL
// database in TEST_DATABASE_URL (use an empty database) with TEST_PRISMA_SCHEMA=prisma/postgres/schema.prisma.
export default function setup() {
  const url = process.env.TEST_DATABASE_URL ?? "file:./test.db";
  const schema = process.env.TEST_PRISMA_SCHEMA ?? "prisma/schema.prisma";
  if (url.startsWith("file:")) rmSync("prisma/test.db", { force: true });
  execSync(`npx prisma db push --skip-generate --schema ${schema}`, {
    stdio: "inherit",
    env: { ...process.env, DATABASE_URL: url },
  });
}
