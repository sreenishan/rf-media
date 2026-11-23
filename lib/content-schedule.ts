import "server-only";
import { db } from "@/lib/db";
import { UserError } from "@/lib/action";
import { parseJson, stringList, toJson } from "@/lib/json";
import { validateForPlatform } from "@/lib/ai/review";
import { assertCan, recordUsage } from "@/lib/billing/entitlements";
import { enqueue } from "@/lib/jobs/queue";
import { publishRouteFor } from "@/lib/integrations/adapters";

/**
 * Who is scheduling: a signed-in member (a WorkspaceContext fits), or the automation acting for the
 * member who created a content plan.
 */
export type ScheduleActor = {
  user: { id: string; emailVerifiedAt: Date | null };
  workspace: { id: string; requireApproval: boolean };
};

/** Scheduling rules shared by the studio, bulk actions and automation. Server-only, never a server action. */
async function getItem(ctx: ScheduleActor, id: string) {
  const item = await db.contentItem.findFirst({ where: { id, workspaceId: ctx.workspace.id }, include: { socialAccount: true } });
  if (!item) throw new UserError("This post no longer exists.");
  return item;
}

async function activity(contentItemId: string, actorUserId: string, action: string, note = "") {
  await db.contentActivity.create({ data: { contentItemId, actorUserId, action, note } });
}

/** What the job runner stores in platformPayload when it sends a reminder (the studio reads them). */
const REMINDER_KEYS = ["reminderSentAt", "reason"];

/**
 * The post's platformPayload without the reminder sent for an earlier time. Everything else stays,
 * notably the publishing progress the Instagram and Facebook adapters save under their own keys.
 */
export function withoutReminder(platformPayload: string): Record<string, unknown> {
  const payload = parseJson<unknown>(platformPayload, {});
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return {};
  return Object.fromEntries(Object.entries(payload).filter(([key]) => !REMINDER_KEYS.includes(key)));
}

/**
 * The post's platformPayload for its new time: without the reminder sent for an earlier time. Scheduling a
 * failed post again (Retry, Publish now or Schedule) is also the go-ahead to send it after a LinkedIn
 * attempt that was sent but never confirmed: that failure told a person to check LinkedIn first. A post
 * that reached draft or approved another way (say, its account was disconnected mid-publish) keeps the
 * note, so its next attempt stops and shows that warning first. A post LinkedIn did confirm stays
 * recorded, so the next attempt records that post instead of sending another. The images LinkedIn already
 * has stay too, to be used again.
 */
export function payloadForNewTime(platformPayload: string, wasFailed: boolean): Record<string, unknown> {
  const payload = withoutReminder(platformPayload);
  const li = payload.linkedin;
  if (wasFailed && li && typeof li === "object" && !Array.isArray(li) && typeof (li as Record<string, unknown>).postUrn !== "string") {
    const attempt = { ...(li as Record<string, unknown>) };
    delete attempt.sentAt;
    payload.linkedin = attempt;
  }
  return payload;
}

export async function assertSchedulable(ctx: ScheduleActor, item: Awaited<ReturnType<typeof getItem>>) {
  if (!ctx.user.emailVerifiedAt) throw new UserError("Verify your email address before scheduling posts.");
  if (!item.socialAccount) throw new UserError("Choose a social account first.");
  if (item.status === "publishing") throw new UserError("This post is being published right now.");
  if (item.status === "published") throw new UserError("This post has already been published.");
  if (ctx.workspace.requireApproval && !["approved", "scheduled", "failed"].includes(item.status)) {
    throw new UserError("This workspace requires approval before scheduling. Submit it for review first.");
  }
  if (item.status === "failed" && ctx.workspace.requireApproval && !item.approvedAt) throw new UserError("This post needs approval first.");
  const ids = stringList(item.mediaAssetIds);
  const media = ids.length ? await db.mediaAsset.findMany({ where: { id: { in: ids }, workspaceId: item.workspaceId } }) : [];
  const route = publishRouteFor(item.socialAccount, item.format, media);
  if (route.mode === "blocked") throw new UserError(route.reason);
  const errors = validateForPlatform({
    platform: item.socialAccount.platform,
    format: item.format,
    hook: item.hook,
    caption: item.caption,
    cta: item.cta,
    hashtags: stringList(item.hashtags),
    mediaCount: ids.length,
    // In the order chosen: a carousel's first photo sets its shape.
    media: ids.map((id) => media.find((m) => m.id === id)).filter((m): m is NonNullable<typeof m> => !!m),
    direct: route.mode === "direct",
  }).filter((v) => v.level === "error");
  if (errors.length) throw new UserError(errors.map((e) => e.message).join(" "));
}

/**
 * `ifScheduledAt`: only reschedule while the post is still scheduled, for this time. Automation moving a
 * post must never override a person who picked another time, took it off the schedule or cancelled it.
 */
export async function scheduleAt(ctx: ScheduleActor, id: string, when: Date, opts: { note?: string; ifScheduledAt?: Date } = {}) {
  const item = await getItem(ctx, id);
  const changed = () => new UserError("Someone else changed this post just now. Please try again.");
  if (opts.ifScheduledAt && (item.status !== "scheduled" || item.scheduledAt?.getTime() !== opts.ifScheduledAt.getTime())) throw changed();
  await assertSchedulable(ctx, item);
  // While publishing is paused, posts can be scheduled for later but not published now.
  if (when.getTime() < Date.now() + 60_000) {
    const ws = await db.workspace.findUnique({ where: { id: ctx.workspace.id }, select: { publishingPausedAt: true } });
    if (ws?.publishingPausedAt) throw new UserError("Publishing is paused for this workspace. Resume it on the Automation page, or schedule for a later time.");
  }
  const firstTime = item.status !== "scheduled";
  if (firstTime) await assertCan(ctx.workspace.id, { meter: "post_scheduled" });
  // Write only while the post still has the status checked above. Since that read, a publish job may
  // have started on it (pulling it back from "publishing" would make a second job publish it again),
  // or someone may have sent it back to draft (an edit in an approval workspace) or cancelled it:
  // scheduling it anyway would publish what nobody approved, or what was cancelled.
  // A new time is a new publish: a reminder sent for the old time no longer applies, and scheduling a failed
  // post again lets a LinkedIn post that was sent but never confirmed go out again (payloadForNewTime).
  const moved = await db.contentItem.updateMany({
    where: { id, status: opts.ifScheduledAt ? "scheduled" : item.status, ...(opts.ifScheduledAt ? { scheduledAt: opts.ifScheduledAt } : {}) },
    data: { status: "scheduled", scheduledAt: when, lastError: null, publishMode: "direct", platformPayload: toJson(payloadForNewTime(item.platformPayload, item.status === "failed")) },
  });
  if (moved.count === 0) {
    const now = await db.contentItem.findUnique({ where: { id }, select: { status: true } });
    if (now?.status === "publishing" || now?.status === "published") throw new UserError("This post is being published right now.");
    throw new UserError("Someone else changed this post just now. Please try again.");
  }
  // Idempotency key includes the exact time: rescheduling creates a new job and the old one becomes a no-op.
  // If queuing fails after the write above, the old job's next run queues this one (handlePublish).
  await enqueue("publish_content", `publish:${id}:${when.toISOString()}`, { contentId: id, scheduledAt: when.toISOString() }, { runAt: when, workspaceId: ctx.workspace.id, rearm: true });
  if (firstTime) await recordUsage(ctx.workspace.id, ctx.user.id, "post_scheduled", { contentId: id });
  await activity(id, ctx.user.id, firstTime ? "scheduled" : "rescheduled", opts.note ? `${when.toISOString()} · ${opts.note}` : when.toISOString());
  return item;
}

