import "server-only";
import { db } from "@/lib/db";
import { UserError } from "@/lib/action";
import { stringList } from "@/lib/json";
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

export async function assertSchedulable(ctx: ScheduleActor, item: Awaited<ReturnType<typeof getItem>>) {
  if (!ctx.user.emailVerifiedAt) throw new UserError("Verify your email address before scheduling posts.");
  if (!item.socialAccount) throw new UserError("Choose a social account first.");
  if (["published", "publishing"].includes(item.status)) throw new UserError("This post has already been published.");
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

export async function scheduleAt(ctx: ScheduleActor, id: string, when: Date, opts: { note?: string } = {}) {
  const item = await getItem(ctx, id);
  await assertSchedulable(ctx, item);
  // While publishing is paused, posts can be scheduled for later but not published now.
  if (when.getTime() < Date.now() + 60_000) {
    const ws = await db.workspace.findUnique({ where: { id: ctx.workspace.id }, select: { publishingPausedAt: true } });
    if (ws?.publishingPausedAt) throw new UserError("Publishing is paused for this workspace. Resume it on the Automation page, or schedule for a later time.");
  }
  const firstTime = item.status !== "scheduled";
  if (firstTime) await assertCan(ctx.workspace.id, { meter: "post_scheduled" });
  await db.contentItem.update({ where: { id }, data: { status: "scheduled", scheduledAt: when, lastError: null } });
  // Idempotency key includes the exact time: rescheduling creates a new job and the old one becomes a no-op.
  await enqueue("publish_content", `publish:${id}:${when.toISOString()}`, { contentId: id, scheduledAt: when.toISOString() }, { runAt: when, workspaceId: ctx.workspace.id, rearm: true });
  if (firstTime) await recordUsage(ctx.workspace.id, ctx.user.id, "post_scheduled", { contentId: id });
  await activity(id, ctx.user.id, firstTime ? "scheduled" : "rescheduled", opts.note ? `${when.toISOString()} · ${opts.note}` : when.toISOString());
  return item;
}

