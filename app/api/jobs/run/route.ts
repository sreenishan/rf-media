import { NextResponse } from "next/server";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import { JOB_RUN_BUDGET_MS, PLAN_JOB_TYPES, runDueJobs, runPlanDrafts, runPlanVideos, scheduleDailySyncs } from "@/lib/jobs/runner";
import { runCampaignAlerts } from "@/lib/alerts-run";
import { runRecurringPosts } from "@/lib/recurrence-run";
import { runAutoContinue, runAutoStart } from "@/lib/automation";
import { runPlanBatches } from "@/lib/content-plan-create";
import { db } from "@/lib/db";
import { SCHEDULER_HEARTBEAT_KEY } from "@/lib/jobs/queue";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * Runs due background jobs. Called every minute by a scheduler: `npm run worker`, a cron service,
 * or Vercel Cron (which sends GET with `Authorization: Bearer $CRON_SECRET`). Protected by CRON_SECRET.
 */
async function run(req: Request) {
  const started = Date.now();
  const elapsed = () => Date.now() - started;
  const auth = req.headers.get("authorization") ?? "";
  if (!env.CRON_SECRET || !safeEqual(auth, `Bearer ${env.CRON_SECRET}`)) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  // Heartbeat: lets the admin dashboard show the scheduler is calling even when no job is due.
  // Stored as a finished job row, which the queue never picks up (it only claims queued jobs).
  await db.job.upsert({
    where: { idempotencyKey: SCHEDULER_HEARTBEAT_KEY },
    create: { type: "scheduler_heartbeat", idempotencyKey: SCHEDULER_HEARTBEAT_KEY, status: "succeeded" },
    update: { status: "succeeded", attempts: 0 },
  });
  const scheduled = await scheduleDailySyncs();
  // Publishing first: it's time-critical. No new job starts after JOB_RUN_BUDGET_MS (maxDuration is 60 s).
  const results = await runDueJobs(25, { excludeTypes: PLAN_JOB_TYPES }, { budgetMs: JOB_RUN_BUDGET_MS - elapsed() });
  // A long plan's later days: their posts are made a few days before they're due (one batch per run, as
  // each can make an AI outline call). Then auto-continue, which also makes one AI call per plan, so at most
  // one of them per run, and drafting gets less time when either ran.
  const batches = await runPlanBatches({ limit: 1 }).catch((err) => {
    console.error("[plan] batches failed", err instanceof Error ? err.message : err);
    return { planBatches: 0, error: true };
  });
  const continued = batches.planBatches
    ? { plansContinued: 0 }
    : await runAutoContinue({ limit: 1 }).catch((err) => {
        console.error("[automation] auto-continue failed", err instanceof Error ? err.message : err);
        return { plansContinued: 0, error: true };
      });
  // Fully automatic workspaces without a running plan get a new 7-day plan (one per run, only when
  // no plan was just continued, so a run makes at most one AI plan call).
  const autoStarted = continued.plansContinued || batches.planBatches
    ? { plansStarted: 0 }
    : await runAutoStart({ limit: 1 }).catch((err) => {
        console.error("[automation] auto-start failed", err instanceof Error ? err.message : err);
        return { plansStarted: 0, error: true };
      });
  // AI drafting for content plans gets at most what's left of the first 40 seconds, so a long
  // publishing run can't push the call past its limit. Drafts that don't fit wait for the next call.
  const drafts = await runPlanDrafts({ budgetMs: Math.max(0, Math.min(continued.plansContinued || autoStarted.plansStarted || batches.planBatches ? 10_000 : 30_000, 40_000 - elapsed())) });
  // A plan post's video (drawing and encoding takes 10–30 s): one per run, only with most of the run left.
  const videos = elapsed() < 20_000
    ? await runPlanVideos().catch((err) => {
        console.error("[automation] video failed", err instanceof Error ? err.message : err);
        return [];
      })
    : [];
  // Campaign alerts never repeat within a week, so running them on every call is safe.
  const alerts = await runCampaignAlerts().catch((err) => {
    console.error("[alerts] campaign alerts failed", err instanceof Error ? err.message : err);
    return { alertsSent: 0, error: true };
  });
  // Recurring posts: one draft copy per occurrence (unique index), so repeated runs are harmless.
  const recurring = await runRecurringPosts().catch((err) => {
    console.error("[recurring] failed", err instanceof Error ? err.message : err);
    return { recurringDraftsCreated: 0, error: true };
  });
  return NextResponse.json({ processed: results.length, results, planDrafts: drafts.length, planVideos: videos.length, ...batches, ...continued, ...autoStarted, accountsScheduled: scheduled, ...alerts, ...recurring });
}

export const GET = run;
export const POST = run;
