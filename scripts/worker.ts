/**
 * Background worker: triggers the durable job runner every 30 seconds.
 * In production, prefer a platform scheduler (cron) calling POST /api/jobs/run.
 * Usage: npm run worker   (reads APP_URL and CRON_SECRET from the environment / .env)
 */
import { readFileSync, existsSync } from "node:fs";

if (existsSync(".env")) {
  for (const line of readFileSync(".env", "utf8").split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]!]) process.env[m[1]!] = m[2]!.replace(/^"|"$/g, "");
  }
}

const url = new URL("/api/jobs/run", process.env.APP_URL ?? "http://localhost:3000").toString();
const secret = process.env.CRON_SECRET;
if (!secret) {
  console.error("CRON_SECRET is not set");
  process.exit(1);
}

async function tick() {
  try {
    const res = await fetch(url, { method: "POST", headers: { Authorization: `Bearer ${secret}` } });
    const body = (await res.json()) as { processed?: number; results?: unknown[] };
    if (!res.ok) console.error(`[worker] ${res.status}`, body);
    else if (body.processed) console.log(`[worker] processed ${body.processed}`, body.results);
  } catch (err) {
    console.error("[worker] runner unreachable:", (err as Error).message);
  }
}

console.log(`[worker] polling ${url} every 30s`);
void tick();
setInterval(tick, 30_000);
