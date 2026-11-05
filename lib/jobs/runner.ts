import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { toJson } from "@/lib/json";
import { claimDueJobs, completeJob, enqueue, failJob } from "@/lib/jobs/queue";
import { publishContent, PublishError } from "@/lib/integrations/adapters";
import { generateDemoData } from "@/lib/demo";
import { notify } from "@/lib/activity";
import { getPlatform } from "@/lib/platforms";
import { ensureAccessToken, markExpired, TokenError } from "@/lib/integrations/tokens";
import { LinkedInError, syncLinkedInAccount } from "@/lib/integrations/linkedin";
import { deliverWebhook, WebhookError } from "@/lib/webhooks-send";

type Job = Awaited<ReturnType<typeof claimDueJobs>>[number];

/** Processes due jobs. Safe to run concurrently from several workers. */
export async function runDueJobs(limit = 20) {
  const workerId = `worker-${randomUUID().slice(0, 8)}`;
  const jobs = await claimDueJobs(workerId, limit);
  const results: { id: string; type: string; outcome: string }[] = [];
  for (const job of jobs) {
    try {
      const outcome = await handle(job);
      await completeJob(job.id);
      results.push({ id: job.id, type: job.type, outcome });
    } catch (err) {
      const retryable = err instanceof PublishError || err instanceof WebhookError ? err.retryable : true;
      const message = err instanceof Error ? err.message : "Unknown error";
      const willRetry = await failJob(job.id, job.attempts, job.maxAttempts, message, retryable);
      if (job.type === "publish_content") await onPublishFailure(job, message, willRetry);
      results.push({ id: job.id, type: job.type, outcome: willRetry ? "retrying" : "failed" });
    }
  }
  return results;
}

async function handle(job: Job): Promise<string> {
  const payload = JSON.parse(job.payload) as Record<string, string>;
  if (job.type === "publish_content") return handlePublish(job, payload.contentId!, payload.scheduledAt!);
  if (job.type === "sync_account") return handleSync(payload.socialAccountId!);
  if (job.type === "deliver_webhook") return deliverWebhook(payload.deliveryId!);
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
      db.publishAttempt.create({ data: { contentItemId: item.id, jobId: job.id, attemptNumber, status: "reminder_sent", response: toJson({ reason: outcome.reason }) } }),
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
      data: { contentItemId: item.id, jobId: job.id, attemptNumber, status: "succeeded", response: toJson({ platformPostId: outcome.platformPostId, simulated: outcome.simulated }) },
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

async function onPublishFailure(job: Job, message: string, willRetry: boolean) {
  const { contentId } = JSON.parse(job.payload) as { contentId: string };
  const item = await db.contentItem.findUnique({ where: { id: contentId } });
  if (!item || item.status === "published") return;
  const attemptNumber = (await db.publishAttempt.count({ where: { contentItemId: item.id } })) + 1;
  await db.publishAttempt.create({ data: { contentItemId: item.id, jobId: job.id, attemptNumber, status: "failed", error: message } });
  if (willRetry) {
    await db.contentItem.update({ where: { id: item.id }, data: { lastError: `${message} Retrying automatically.` } });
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
