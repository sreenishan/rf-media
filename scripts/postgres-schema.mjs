/**
 * Generates prisma/postgres/schema.prisma from prisma/schema.prisma (the single source of truth),
 * switching the datasource to PostgreSQL. Staging/production use this schema and its own migrations
 * in prisma/postgres/migrations. Run after every schema change:  npm run db:pg:schema
 * With --check, exits non-zero if the generated file is out of date (used in CI).
 */
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";

const source = readFileSync("prisma/schema.prisma", "utf8");
const marker = /datasource db \{[\s\S]*?\}/;
if (!marker.test(source)) throw new Error("datasource block not found in prisma/schema.prisma");

const header = `// GENERATED from prisma/schema.prisma by scripts/postgres-schema.mjs — do not edit by hand.\n// Used for staging and production (PostgreSQL). Edit prisma/schema.prisma, then run: npm run db:pg:schema\n\n`;
const out =
  header +
  source.replace(marker, `datasource db {\n  provider = "postgresql"\n  url      = env("DATABASE_URL")\n}`);

const target = "prisma/postgres/schema.prisma";
if (process.argv.includes("--check")) {
  const current = existsSync(target) ? readFileSync(target, "utf8") : "";
  if (current.replace(/\r\n/g, "\n") !== out.replace(/\r\n/g, "\n")) {
    console.error(`${target} is out of date. Run: npm run db:pg:schema and add a Postgres migration.`);
    process.exit(1);
  }
  console.log(`${target} is up to date.`);
} else {
  mkdirSync("prisma/postgres", { recursive: true });
  writeFileSync(target, out);
  console.log(`Wrote ${target}`);
}
