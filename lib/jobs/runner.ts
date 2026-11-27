import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { parseJson, toJson } from "@/lib/json";
import {
  claimDueJobs, completeJob, deferJob, enqueue, failJob, JobDeferred, MAX_DEFER_AGE_MS, releaseJobs, releaseStrandedJobs, retryDelayMs, startJob,
  type JobType,
} from "@/lib/jobs/queue";
import { publishContent, PublishError } from "@/lib/integrations/adapters";
import { notify } from "@/lib/activity";
import { getPlatform } from "@/lib/platforms";
import { ensureAccessToken, markExpired, renewAccess, TokenError } from "@/lib/integrations/tokens";
import { LinkedInError, syncLinkedInAccount } from "@/lib/integrations/linkedin";
import { InstagramError, syncInstagramAccount } from "@/lib/integrations/instagram";
import { deliverWebhook, WebhookError } from "@/lib/webhooks-send";
import { draftPlanPost, onPlanDraftFailure } from "@/lib/content-plan-run";
import { automatePlanPost, onAutomationFailure, onVideoFailure, renderPlanVideo } from "@/lib/plan-automation";
import type { Design } from "@/lib/design/types";
import { findPlaceholder } from "@/lib/ai/review";
import { runMediaCleanup } from "@/lib/media-cleanup";
import { withoutReminder } from "@/lib/content-schedule";
import { isTooLate, ranFarTooLate } from "@/lib/late-posts";
import { handleLatePost, holdInterruptedPost } from "@/lib/late-posts-run";

type Job = Awaited<ReturnType<typeof claimDueJobs>>[number];

/**
 * How long runDueJobs keeps starting jobs. /api/jobs/run may run for 60 seconds and has more to do
 * afterwards, and a job started just before the limit still needs time to finish.
 */
export const JOB_RUN_BUDGET_MS = 35_000;

/**
 * How long into a run publish jobs may still start. One publish can take most of a minute (a
 * Facebook album is allowed 45 seconds), so one started later could be stopped at the run's
 * 60-second limit halfway through. Later publish jobs wait for the next run, which takes them first
 * (they're the oldest due jobs).
 */
export const PUBLISH_START_WINDOW_MS = 12_000;

type JobFilter = NonNullable<Parameters<typeof claimDueJobs>[2]>;

/** Only this workspace's due jobs of these types: what a person's own request (Publish now, Sync now) may run. */
export const ownJobs = (workspaceId: string, ...types: JobType[]): JobFilter => ({ types, workspaceId });

/** The same filter without publish jobs, or null when only publish jobs were asked for. */
function withoutPublishing(filter: JobFilter): JobFilter | null {
  if (filter.types) {
    const types = filter.types.filter((t) => t !== "publish_content");
    return types.length ? { types, workspaceId: filter.workspaceId } : null;
  }
  return { excludeTypes: [...(filter.excludeTypes ?? []), "publish_content"], workspaceId: filter.workspaceId };
}

/**
 * Content-plan work (AI drafts, fully automatic finishing, and server-made videos): slow, so never run
 * inline. runPlanDrafts takes the AI work and runPlanVideos the videos, one per scheduler run.
 */
export const PLAN_JOB_TYPES: JobType[] = ["generate_plan_post", "automate_plan_post", "render_plan_video"];
const PLAN_AI_TYPES: JobType[] = ["generate_plan_post", "automate_plan_post"];

/**
 * Processes due jobs. Safe to run concurrently from several workers. Jobs are claimed a few at a
 * time and none is started once `budgetMs` has passed (publish jobs only within `publishWindowMs`),
 * so a slow job can't leave a long list of claimed jobs locked, or a post half-published, when the
 * request is stopped at its time limit.
 * AI drafting for content plans is left to runPlanDrafts by default, so inline callers never wait on AI.
 */
export async function runDueJobs(
  limit = 20,
  filter: JobFilter = { excludeTypes: PLAN_JOB_TYPES },
  opts: { budgetMs?: number; batchSize?: number; publishWindowMs?: number } = {},
) {
  const started = Date.now();
  const outOfTime = () => Date.now() - started >= (opts.budgetMs ?? JOB_RUN_BUDGET_MS);
  const publishWindowOver = () => Date.now() - started >= (opts.publishWindowMs ?? PUBLISH_START_WINDOW_MS);
  const workerId = `worker-${randomUUID().slice(0, 8)}`;
  await giveUpOnCutOffJobs(workerId);
  const results: JobResult[] = [];
  while (results.length < limit && !outOfTime()) {
    const claimFilter = publishWindowOver() ? withoutPublishing(filter) : filter;
    if (!claimFilter) break;
    const jobs = await claimDueJobs(workerId, Math.min(opts.batchSize ?? 5, limit - results.length), claimFilter);
    if (!jobs.length) break;
    // First attempts go before retries: a job whose last run was cut off is the likeliest to be cut
    // off again, and the jobs claimed with it would be stranded with it.
    jobs.sort((a, b) => a.attempts - b.attempts);
    for (const [i, job] of jobs.entries()) {
      if (outOfTime()) {
        // Hand back what wasn't started, so the next run takes it instead of waiting for the lock to expire.
        await releaseJobs(jobs.slice(i).map((j) => j.id), workerId);
        return results;
      }
      if (job.type === "publish_content" && publishWindowOver()) {
        // Too late in this run to publish safely: back to the queue, unchanged, for the next run.
        await releaseJobs([job.id], workerId);
        continue;
      }
      results.push(await processJob(job, workerId));
    }
  }
  return results;
}

type JobResult = { id: string; type: string; outcome: string };

/**
 * A job whose run is cut off (its request stopped or timed out mid-job) never reaches failJob, so
 * the queue gives back the ones that have used every attempt this way: fail them like any final
 * failure, so the job stops and its post doesn't stay "publishing" with nobody told.
 */
async function giveUpOnCutOffJobs(workerId: string) {
  for (const job of await releaseStrandedJobs(workerId)) {
    try {
      if (job.type === "publish_content") await failCutOffPublish(job);
      if (job.type === "generate_plan_post") {
        await onPlanDraftFailure(JSON.parse(job.payload).contentId, "Writing this draft kept getting cut off before it finished, so RF Media stopped trying.", false);
      }
      if (job.type === "render_plan_video") await onVideoFailure(JSON.parse(job.payload).contentId, "making it kept getting cut off");
      await failJob(job.id, job.attempts, job.maxAttempts, `Gave up after ${job.attempts} attempts: the run kept getting cut off before it finished (timed out or stopped).`, false);
    } catch (err) {
      // The job stays locked to this worker; once that lock expires, a later run tries again.
      console.error("[jobs] couldn't stop a cut-off job", job.id, err instanceof Error ? err.message : err);
    }
  }
}

async function failCutOffPublish(job: Job) {
  const { contentId, scheduledAt } = JSON.parse(job.payload) as { contentId: string; scheduledAt?: string };
  const item = await db.contentItem.findUnique({ where: { id: contentId }, include: { socialAccount: true } });
  // Only the post this job was publishing: one rescheduled or finished since then isn't this job's.
  if (!item || !["scheduled", "publishing"].includes(item.status) || item.scheduledAt?.toISOString() !== scheduledAt) return;
  const platform = item.socialAccount ? getPlatform(item.socialAccount.platform).name : "the platform";
  await onPublishFailure(job, `Publishing kept getting cut off before it could finish, so RF Media stopped trying. Check ${platform} first: if the post isn't there, retry.`, null);
}

async function processJob(claimed: Job, workerId: string): Promise<JobResult> {
  // False when another worker took the job over after this one's lock expired: it's theirs now.
  if (!(await startJob(claimed.id, workerId))) return { id: claimed.id, type: claimed.type, outcome: "skipped: taken over by another worker" };
  const job = { ...claimed, attempts: claimed.attempts + 1 };
  try {
    const outcome = await handle(job);
    await completeJob(job.id);
    return { id: job.id, type: job.type, outcome };
  } catch (err) {
    // How long the job has been waiting: from the handler when it knows (a publish job's saved progress
    // says when its wait began), otherwise from its first deferral, kept in the payload. Never from when
    // the job was created: a job queued days before it's due, or before an outage, would give up at once.
    // A run that was held up for hours (the scheduler or the database was down) restarts the wait: the
    // job wasn't waiting its turn meanwhile, nothing ran it.
    if (err instanceof JobDeferred) {
      const payload = parseJson<Record<string, unknown>>(job.payload, {});
      const stored = typeof payload.deferredSince === "string" ? new Date(payload.deferredSince) : null;
      const firstWait = stored && !Number.isNaN(stored.getTime()) && !ranFarTooLate(claimed.runAt) ? stored : null;
      const since = err.since ?? firstWait ?? new Date();
      if (Date.now() - since.getTime() < MAX_DEFER_AGE_MS) {
        // Written every time, into the job's current payload: a handler may have rewritten it during the
        // run without this field (media cleanup keeps only its own keys).
        await deferJob(job.id, err.delayMs, err.message, err.since ? null : since);
        if (job.type === "generate_plan_post") await onPlanDraftFailure(JSON.parse(job.payload).contentId, err.message, true);
        return { id: job.id, type: job.type, outcome: "deferred" };
      }
    }
    const retryable = err instanceof PublishError || err instanceof WebhookError ? err.retryable : true;
    const message = err instanceof Error ? err.message : "Unknown error";
    // The platform's Retry-After (rate limits), when it gave one, sets the minimum wait.
    const retryAfterMs = (err as { retryAfterMs?: number | null }).retryAfterMs ?? null;
    const willRetry = await failJob(job.id, job.attempts, job.maxAttempts, message, retryable, retryAfterMs);
    // In the server log too, so a failing job can be diagnosed without database access. Job messages
    // are written for people and never contain tokens.
    console.warn(`[jobs] ${job.type} failed (attempt ${job.attempts} of ${job.maxAttempts}, ${willRetry ? "will retry" : "giving up"}): ${message.slice(0, 500)}`);
    const retryAt = willRetry ? new Date(Date.now() + retryDelayMs(job.attempts, retryAfterMs)) : null;
    if (job.type === "publish_content") await onPublishFailure(job, message, retryAt);
    if (job.type === "generate_plan_post") await onPlanDraftFailure(JSON.parse(job.payload).contentId, message, willRetry);
    if (job.type === "automate_plan_post" && !willRetry) await onAutomationFailure(JSON.parse(job.payload).contentId, message);
    if (job.type === "render_plan_video" && !willRetry) await onVideoFailure(JSON.parse(job.payload).contentId, message);
    return { id: job.id, type: job.type, outcome: willRetry ? "retrying" : "failed" };
  }
}

/**
 * Writes content-plan drafts a few at a time in parallel, starting new ones only while there's time
 * left, so a long plan never pushes a request past its time limit. Unfinished drafts wait for the next run.
 */
export async function runPlanDrafts(opts: { budgetMs?: number; concurrency?: number } = {}) {
  const budget = opts.budgetMs ?? 35_000;
  const concurrency = opts.concurrency ?? 2;
  const started = Date.now();
  const workerId = `plan-${randomUUID().slice(0, 8)}`;
  await giveUpOnCutOffJobs(workerId);
  const results: JobResult[] = [];
  while (Date.now() - started < budget) {
    const jobs = await claimDueJobs(workerId, concurrency, { types: PLAN_AI_TYPES });
    if (!jobs.length) break;
    const batch = await Promise.all(jobs.map((job) => processJob(job, workerId)));
    results.push(...batch);
    // The AI provider is rate limiting: stop here and let the deferred drafts wait their turn.
    if (batch.some((r) => r.outcome === "deferred")) break;
  }
  return results;
}

/** Makes at most one plan post's video (it takes several seconds of drawing and encoding). */
export async function runPlanVideos() {
  const workerId = `video-${randomUUID().slice(0, 8)}`;
  await giveUpOnCutOffJobs(workerId);
  const [job] = await claimDueJobs(workerId, 1, { types: ["render_plan_video"] });
  return job ? [await processJob(job, workerId)] : [];
}

async function handle(job: Job): Promise<string> {
  const payload = JSON.parse(job.payload) as Record<string, string>;
  if (job.type === "publish_content") return handlePublish(job, payload.contentId!, payload.scheduledAt!);
  if (job.type === "sync_account") return handleSync(payload.socialAccountId!);
  if (job.type === "deliver_webhook") return deliverWebhook(payload.deliveryId!);
  if (job.type === "generate_plan_post") return draftPlanPost(payload.contentId!);
  if (job.type === "automate_plan_post") return automatePlanPost(payload.contentId!);
  if (job.type === "render_plan_video") return renderPlanVideo(payload.contentId!, (payload as unknown as { design: Design }).design);
  if (job.type === "cleanup_media") return runMediaCleanup(job);
  throw new PublishError(`Unknown job type ${job.type}`, false);
}

async function handlePublish(job: Job, contentId: string, scheduledAtIso: string): Promise<string> {
  const item = await db.contentItem.findUnique({ where: { id: contentId }, include: { socialAccount: true } });
  if (!item) return "skipped: content deleted";
  // Stale job: the post was rescheduled, cancelled, or already handled.
  if (!item.scheduledAt || item.scheduledAt.toISOString() !== scheduledAtIso) {
    // If the write that rescheduled it went through but queuing its new job didn't (scheduleAt writes the
    // post first), the post would never go out: queue it now. Does nothing when that job exists.
    if (item.status === "scheduled" && item.scheduledAt) {
      const when = item.scheduledAt;
      await enqueue("publish_content", `publish:${item.id}:${when.toISOString()}`, { contentId: item.id, scheduledAt: when.toISOString() }, { runAt: when, workspaceId: item.workspaceId });
    }
    return "skipped: rescheduled";
  }
  if (item.status === "published" || item.platformPostId) return "skipped: already published";
  if (!["scheduled", "publishing"].includes(item.status)) return `skipped: status ${item.status}`;
  if (!item.socialAccount) {
    // Its LinkedIn account was removed after RF Media sent the post: it may be live there.
    const li = parseJson<{ linkedin?: { sentAt?: unknown; postUrn?: unknown } }>(item.platformPayload, {}).linkedin;
    if (li?.sentAt || li?.postUrn) {
      throw new PublishError("This post's LinkedIn account was removed after RF Media sent the post, so it may already be on LinkedIn. Check there before scheduling it again: if it's there, mark it as published.", false, "linkedin_unconfirmed");
    }
    throw new PublishError("No social account selected for this post.", false, "no_account");
  }
  // Paused: hold the post as scheduled. Resuming queues it again (or flags it if its time has passed).
  // The post can't outlive its workspace (it's deleted with it), so the workspace is always there: its zone is the fallback for notes.
  const ws = await db.workspace.findUniqueOrThrow({ where: { id: item.workspaceId }, select: { id: true, publishingPausedAt: true, automationMode: true, requireApproval: true, timezone: true } });
  if (ws.publishingPausedAt && item.status === "scheduled") return "skipped: publishing paused";
  // Its reminder already went out (this job ran again after being cut off): don't remind twice.
  if (item.status === "scheduled" && item.publishMode === "reminder" && parseJson<{ reminderSentAt?: string }>(item.platformPayload, {}).reminderSentAt) {
    return "skipped: reminder already sent";
  }
  // Never start a post more than 2 hours after its time (the scheduler or the database was down): it's
  // moved, held for a person or skipped instead, and the owners are told.
  if (item.status === "scheduled" && isTooLate(new Date(scheduledAtIso))) return handleLatePost(job.id, item, ws, new Date(scheduledAtIso));
  // A post already publishing carries on: a retry or deferral, or a run cut off mid-publish and picked up
  // minutes later. But if this run itself was held up for hours, it only checks whether the earlier
  // attempt went live: nothing new goes out late, or twice.
  const recoverOnly = item.status === "publishing" && ranFarTooLate(job.runAt);
  // Last line of defence (e.g. posts scheduled before this check existed): never post unfilled placeholders.
  const placeholder = findPlaceholder(item);
  if (placeholder) {
    throw new PublishError(`Not published: the post still contains the placeholder ${placeholder}. Replace it with real details, then schedule it again.`, false, "unfilled_placeholder");
  }

  // State guard: only one runner can move scheduled -> publishing, and only for this job's time. The
  // post read above may be stale: if it was rescheduled since (say "Publish now" was clicked), the
  // job for the new time publishes it, not this one.
  if (item.status === "scheduled") {
    const moved = await db.contentItem.updateMany({
      where: { id: item.id, status: "scheduled", scheduledAt: new Date(scheduledAtIso) },
      data: { status: "publishing" },
    });
    if (moved.count !== 1) return "skipped: claimed elsewhere";
  }

  const outcome = await publishContent(item.socialAccount, item, job.idempotencyKey, { recoverOnly });
  const platformName = getPlatform(item.socialAccount.platform).name;
  if (outcome.kind === "not_published") return holdInterruptedPost(job.id, item, ws, new Date(scheduledAtIso), platformName);
  const attemptNumber = (await db.publishAttempt.count({ where: { contentItemId: item.id } })) + 1;

  if (outcome.kind === "reminder") {
    await db.$transaction([
      db.contentItem.update({
        where: { id: item.id },
        data: {
          status: "scheduled",
          publishMode: "reminder",
          // Any publishing progress saved by an earlier direct attempt stays, so a later direct publish can check it.
          platformPayload: toJson({ ...withoutReminder(item.platformPayload), reminderSentAt: new Date().toISOString(), reason: outcome.reason }),
        },
      }),
      db.publishAttempt.create({ data: { contentItemId: item.id, jobId: job.id, attemptNumber, status: "reminder_sent", scheduledFor: new Date(scheduledAtIso), response: toJson({ reason: outcome.reason }) } }),
      db.contentActivity.create({ data: { contentItemId: item.id, action: "comment", note: "Reminder sent: ready to post manually." } }),
    ]);
    await notify(item.workspaceId, { userIds: [item.createdById], roles: ["owner", "admin"] }, {
      type: "publish_reminder",
      title: `Time to post on ${platformName}`,
      body: `“${item.title || item.hook || "Untitled"}” is ready. Copy it, post it, then mark it as published.`,
      link: `/app/studio/${item.id}`,
    });
    return "reminder";
  }

  await db.$transaction([
    db.contentItem.update({
      where: { id: item.id },
      // "direct" even if a reminder went out for an earlier time: the platform posted it, not a person.
      data: { status: "published", publishMode: "direct", publishedAt: new Date(), platformPostId: outcome.platformPostId, publishedUrl: outcome.url, lastError: null },
    }),
    db.publishAttempt.create({
      data: {
        contentItemId: item.id,
        jobId: job.id,
        attemptNumber,
        status: "succeeded",
        scheduledFor: new Date(scheduledAtIso),
        url: outcome.url,
        response: toJson({ platformPostId: outcome.platformPostId, simulated: outcome.simulated }),
      },
    }),
    db.contentActivity.create({
      data: { contentItemId: item.id, action: "published", note: outcome.simulated ? "Simulated publish (demo account) — nothing was sent to a platform." : `Confirmed by ${platformName}.` },
    }),
  ]);
  await notify(item.workspaceId, { userIds: [item.createdById] }, {
    type: "published",
    title: outcome.simulated ? `Simulated publish on ${platformName}` : `Published on ${platformName}`,
    body: item.title || item.hook || "Your post",
    link: `/app/studio/${item.id}`,
  });
  return outcome.simulated ? "simulated" : "published";
}

async function onPublishFailure(job: Job, message: string, retryAt: Date | null) {
  const { contentId, scheduledAt } = JSON.parse(job.payload) as { contentId: string; scheduledAt?: string };
  const item = await db.contentItem.findUnique({ where: { id: contentId } });
  if (!item || item.status === "published") return;
  // The post has a new time since (moved after this job failed partway): this job's failure isn't the post's.
  if (scheduledAt && item.scheduledAt && item.scheduledAt.toISOString() !== scheduledAt) return;
  const attemptNumber = (await db.publishAttempt.count({ where: { contentItemId: item.id } })) + 1;
  await db.publishAttempt.create({
    data: { contentItemId: item.id, jobId: job.id, attemptNumber, status: "failed", error: message, scheduledFor: scheduledAt ? new Date(scheduledAt) : null, retryAt },
  });
  if (retryAt) {
    const minutes = Math.max(1, Math.round((retryAt.getTime() - Date.now()) / 60_000));
    await db.contentItem.update({ where: { id: item.id }, data: { lastError: `${message} Retrying automatically in about ${minutes} minute${minutes === 1 ? "" : "s"}.` } });
    return;
  }
  await db.contentItem.update({ where: { id: item.id }, data: { status: "failed", lastError: message } });
  await db.contentActivity.create({ data: { contentItemId: item.id, action: "failed", note: message } });
  await notify(item.workspaceId, { userIds: [item.createdById], roles: ["owner", "admin"] }, {
    type: "publish_failed",
    title: "A post failed to publish",
    body: message,
    link: `/app/publishing?status=failed`,
  });
}

async function handleSync(socialAccountId: string): Promise<string> {
  const found = await db.socialAccount.findUnique({ where: { id: socialAccountId } });
  if (!found) return "skipped: account removed";
  if (found.isDemo) return "skipped: demo account";
  if (found.connectionStatus !== "connected") return `skipped: ${found.connectionStatus}`;
  // Meta access is renewed here, before it can lapse: this job runs when the account is connected and
  // then daily (scheduleDailySyncs). Never when publishing, which has no time to spare.
  const account = await renewAccess(found);
  if (!account) return "expired";
  let token: string;
  try {
    token = await ensureAccessToken(account);
  } catch (err) {
    if (err instanceof TokenError) return "expired";
    throw err;
  }

  if (account.platform === "linkedin") {
    try {
      const r = await syncLinkedInAccount(account, token);
      await db.socialAccount.update({ where: { id: account.id }, data: { lastSyncAt: new Date(), lastError: r.note } });
      return `synced ${r.posts} posts, ${r.days} days`;
    } catch (err) {
      if (err instanceof LinkedInError && err.kind === "auth") {
        await markExpired(account, "LinkedIn no longer accepts this connection. Reconnect to resume syncing.");
        return "expired";
      }
      if (err instanceof LinkedInError && !err.retryable) {
        await db.socialAccount.update({ where: { id: account.id }, data: { lastError: err.message } });
        throw new PublishError(err.message, false);
      }
      throw err;
    }
  }

  if (account.platform === "instagram") {
    try {
      const r = await syncInstagramAccount(account, token);
      await db.socialAccount.update({ where: { id: account.id }, data: { lastSyncAt: new Date(), lastError: r.note } });
      return `synced ${r.posts} posts, ${r.days} days`;
    } catch (err) {
      if (err instanceof InstagramError && err.kind === "auth") {
        await markExpired(account, "Instagram no longer accepts this connection. Reconnect to resume syncing.");
        return "expired";
      }
      // Show every failure on the account, not only final ones: otherwise a sync that keeps failing
      // leaves the account at "Last sync never" with no reason anywhere a person can see.
      const message = err instanceof Error ? err.message : "Unknown error";
      await db.socialAccount
        .update({ where: { id: account.id }, data: { lastError: err instanceof InstagramError && !err.retryable ? message : `The last sync didn't finish: ${message}` } })
        .catch(() => undefined);
      if (err instanceof InstagramError) throw new PublishError(err.message, err.retryable, `instagram_${err.kind}`, err.retryAfterMs);
      throw err;
    }
  }

  // Other platforms' analytics adapters are enabled after API review; record the attempt honestly.
  await db.socialAccount.update({
    where: { id: account.id },
    data: { lastSyncAt: new Date(), lastError: `Connected. Analytics import for ${getPlatform(account.platform).name} isn't available yet.` },
  });
  return "profile verified";
}

/** Enqueue one sync per connected (non-demo) account per day. Idempotent via the date in the key. */
export async function scheduleDailySyncs() {
  const day = new Date().toISOString().slice(0, 10);
  const accounts = await db.socialAccount.findMany({ where: { connectionStatus: "connected", isDemo: false }, select: { id: true, workspaceId: true } });
  for (const a of accounts) await enqueue("sync_account", `sync:${a.id}:daily:${day}`, { socialAccountId: a.id }, { workspaceId: a.workspaceId, maxAttempts: 4 });
  return accounts.length;
}
