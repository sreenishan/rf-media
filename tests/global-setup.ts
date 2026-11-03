import { execSync } from "node:child_process";
import { rmSync } from "node:fs";

// Fresh SQLite database for integration tests.
export default function setup() {
  rmSync("prisma/test.db", { force: true });
  execSync("npx prisma db push --skip-generate", { stdio: "inherit", env: { ...process.env, DATABASE_URL: "file:./test.db" } });
}
