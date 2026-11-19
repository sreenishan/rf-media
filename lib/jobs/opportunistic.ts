import "server-only";
import { db } from "@/lib/db";
import { runDueJobs, runPlanDrafts } from "@/lib/jobs/runner";

/**
 * Safety net for hosts whose scheduler runs rarely (Vercel Hobby crons run once a day): whenever
 * someone uses the app, publish anything that's due. It runs after the response is sent, at most
 * once a minute per server instance, and does nothing when no job is due. Job claiming is atomic,
 * so this can't double-publish alongside the cron or another instance.
 *
 * It doesn't replace a real scheduler: with no app traffic, nothing runs until the next cron call.
 */
export const OPPORTUNISTIC_INTERVAL_MS = 60_000;
let lastRunAt = 0;

export function shouldRunOpportunistically(now: number, last: number, interval = OPPORTUNISTIC_INTERVAL_MS) {
  return now - last >= interval;
}

export async function runDueJobsOpportunistically(now = Date.now()) {
  if (!shouldRunOpportunistically(now, lastRunAt)) return { ran: false as const };
  lastRunAt = now;
  const due = await db.job.count({ where: { status: "queued", runAt: { lte: new Date(now) } } });
  if (due === 0) return { ran: true as const, processed: 0 };
  const results = await runDueJobs(10, { excludeTypes: ["generate_plan_post", "render_plan_video"] });
  const drafts = await runPlanDrafts({ budgetMs: 20_000 });
  return { ran: true as const, processed: results.length + drafts.length };
}
