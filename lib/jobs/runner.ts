import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { toJson } from "@/lib/json";
import { claimDueJobs, completeJob, deferJob, enqueue, failJob, JobDeferred, MAX_DEFER_AGE_MS, retryDelayMs } from "@/lib/jobs/queue";
import { publishContent, PublishError } from "@/lib/integrations/adapters";
import { generateDemoData } from "@/lib/demo";
import { notify } from "@/lib/activity";
import { getPlatform } from "@/lib/platforms";
import { ensureAccessToken, markExpired, TokenError } from "@/lib/integrations/tokens";
import { LinkedInError, syncLinkedInAccount } from "@/lib/integrations/linkedin";
import { InstagramError, syncInstagramAccount } from "@/lib/integrations/instagram";
import { deliverWebhook, WebhookError } from "@/lib/webhooks-send";
import { draftPlanPost, onPlanDraftFailure } from "@/lib/content-plan-run";
import { findPlaceholder } from "@/lib/ai/review";
import { runMediaCleanup } from "@/lib/media-cleanup";

type Job = Awaited<ReturnType<typeof claimDueJobs>>[number];

/** Processes due jobs. Safe to run concurrently from several workers. */
/** AI drafting for content plans is left to runPlanDrafts by default, so inline callers never wait on AI. */
export async function runDueJobs(limit = 20, filter: Parameters<typeof claimDueJobs>[2] = { excludeTypes: ["generate_plan_post"] }) {
  const workerId = `worker-${randomUUID().slice(0, 8)}`;
  const jobs = await claimDueJobs(workerId, limit, filter);
  const results: JobResult[] = [];
  for (const job of jobs) results.push(await processJob(job));
  return results;
}

type JobResult = { id: string; type: string; outcome: string };

async function processJob(job: Job): Promise<JobResult> {
  try {
    const outcome = await handle(job);
    await completeJob(job.id);
    return { id: job.id, type: job.type, outcome };
  } catch (err) {
    // A publish job is often created days before it's due, so a handler can say when its wait began.
    if (err instanceof JobDeferred && Date.now() - (err.since ?? job.createdAt).getTime() < MAX_DEFER_AGE_MS) {
      await deferJob(job.id, err.delayMs, err.message);
      if (job.type === "generate_plan_post") await onPlanDraftFailure(JSON.parse(job.payload).contentId, err.message, true);
      return { id: job.id, type: job.type, outcome: "deferred" };
    }
    const retryable = err instanceof PublishError || err instanceof WebhookError ? err.retryable : true;
    const message = err instanceof Error ? err.message : "Unknown error";
    // The platform's Retry-After (rate limits), when it gave one, sets the minimum wait.
    const retryAfterMs = (err as { retryAfterMs?: number | null }).retryAfterMs ?? null;
    const willRetry = await failJob(job.id, job.attempts, job.maxAttempts, message, retryable, retryAfterMs);
    const retryAt = willRetry ? new Date(Date.now() + retryDelayMs(job.attempts, retryAfterMs)) : null;
    if (job.type === "publish_content") await onPublishFailure(job, message, retryAt);
    if (job.type === "generate_plan_post") await onPlanDraftFailure(JSON.parse(job.payload).contentId, message, willRetry);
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
  const results: JobResult[] = [];
  while (Date.now() - started < budget) {
    const jobs = await claimDueJobs(workerId, concurrency, { types: ["generate_plan_post"] });
    if (!jobs.length) break;
    const batch = await Promise.all(jobs.map(processJob));
    results.push(...batch);
    // The AI provider is rate limiting: stop here and let the deferred drafts wait their turn.
    if (batch.some((r) => r.outcome === "deferred")) break;
  }
  return results;
}

async function handle(job: Job): Promise<string> {
  const payload = JSON.parse(job.payload) as Record<string, string>;
  if (job.type === "publish_content") return handlePublish(job, payload.contentId!, payload.scheduledAt!);
  if (job.type === "sync_account") return handleSync(payload.socialAccountId!);
  if (job.type === "deliver_webhook") return deliverWebhook(payload.deliveryId!);
  if (job.type === "generate_plan_post") return draftPlanPost(payload.contentId!);
  if (job.type === "cleanup_media") return runMediaCleanup(job);
  throw new PublishError(`Unknown job type ${job.type}`, false);
}

async function handlePublish(job: Job, contentId: string, scheduledAtIso: string): Promise<string> {
  const item = await db.contentItem.findUnique({ where: { id: contentId }, include: { socialAccount: true } });
  if (!item) return "skipped: content deleted";
  // Stale job: the post was rescheduled, cancelled, or already handled.
  if (!item.scheduledAt || item.scheduledAt.toISOString() !== scheduledAtIso) return "skipped: rescheduled";
  if (item.status === "published" || item.platformPostId) return "skipped: already published";
  if (!["scheduled", "publishing"].includes(item.status)) return `skipped: status ${item.status}`;
  if (!item.socialAccount) throw new PublishError("No social account selected for this post.", false, "no_account");
  // Paused: hold the post as scheduled. Resuming queues it again (or flags it if its time has passed).
  const ws = await db.workspace.findUnique({ where: { id: item.workspaceId }, select: { publishingPausedAt: true } });
  if (ws?.publishingPausedAt && item.status === "scheduled") return "skipped: publishing paused";
  // Last line of defence (e.g. posts scheduled before this check existed): never post unfilled placeholders.
  const placeholder = findPlaceholder(item);
  if (placeholder) {
    throw new PublishError(`Not published: the post still contains the placeholder ${placeholder}. Replace it with real details, then schedule it again.`, false, "unfilled_placeholder");
  }

  // State guard: only one runner can move scheduled -> publishing.
  if (item.status === "scheduled") {
    const moved = await db.contentItem.updateMany({ where: { id: item.id, status: "scheduled" }, data: { status: "publishing" } });
    if (moved.count !== 1) return "skipped: claimed elsewhere";
  }

  const outcome = await publishContent(item.socialAccount, item, job.idempotencyKey);
  const attemptNumber = (await db.publishAttempt.count({ where: { contentItemId: item.id } })) + 1;
  const platformName = getPlatform(item.socialAccount.platform).name;

  if (outcome.kind === "reminder") {
    await db.$transaction([
      db.contentItem.update({
        where: { id: item.id },
        data: { status: "scheduled", publishMode: "reminder", platformPayload: toJson({ reminderSentAt: new Date().toISOString(), reason: outcome.reason }) },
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
      data: { status: "published", publishedAt: new Date(), platformPostId: outcome.platformPostId, publishedUrl: outcome.url, lastError: null },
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
  const account = await db.socialAccount.findUnique({ where: { id: socialAccountId } });
  if (!account) return "skipped: account removed";
  if (account.isDemo) {
    await generateDemoData(account.id);
    return "demo data refreshed";
  }
  if (account.connectionStatus !== "connected") return `skipped: ${account.connectionStatus}`;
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
      if (err instanceof InstagramError) {
        if (!err.retryable) await db.socialAccount.update({ where: { id: account.id }, data: { lastError: err.message } });
        throw new PublishError(err.message, err.retryable, `instagram_${err.kind}`, err.retryAfterMs);
      }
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
