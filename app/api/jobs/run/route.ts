import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { runDueJobs, scheduleDailySyncs } from "@/lib/jobs/runner";
import { runCampaignAlerts } from "@/lib/alerts-run";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Runs due background jobs. Called every minute by a scheduler: `npm run worker`, a cron service,
 * or Vercel Cron (which sends GET with `Authorization: Bearer $CRON_SECRET`). Protected by CRON_SECRET.
 */
async function run(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  if (!env.CRON_SECRET || !safeEqual(auth, `Bearer ${env.CRON_SECRET}`)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  const scheduled = await scheduleDailySyncs();
  const results = await runDueJobs(25);
  // Campaign alerts never repeat within a week, so running them on every call is safe.
  const alerts = await runCampaignAlerts().catch((err) => {
    console.error("[alerts] campaign alerts failed", err instanceof Error ? err.message : err);
    return { alertsSent: 0, error: true };
  });
  return NextResponse.json({ processed: results.length, results, accountsScheduled: scheduled, ...alerts });
}

export const GET = run;
export const POST = run;
