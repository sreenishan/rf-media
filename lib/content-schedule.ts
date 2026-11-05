import "server-only";
import { db } from "@/lib/db";
import { UserError } from "@/lib/action";
import type { WorkspaceContext } from "@/lib/workspace";
import { stringList } from "@/lib/json";
import { validateForPlatform } from "@/lib/ai/review";
import { assertCan, recordUsage } from "@/lib/billing/entitlements";
import { enqueue } from "@/lib/jobs/queue";
import { publishRoute } from "@/lib/integrations/adapters";

/** Scheduling rules shared by the studio and bulk actions (content plans). Server-only, never a server action. */
async function getItem(ctx: WorkspaceContext, id: string) {
  const item = await db.contentItem.findFirst({ where: { id, workspaceId: ctx.workspace.id }, include: { socialAccount: true } });
  if (!item) throw new UserError("This post no longer exists.");
  return item;
}

async function activity(contentItemId: string, actorUserId: string, action: string, note = "") {
  await db.contentActivity.create({ data: { contentItemId, actorUserId, action, note } });
}

export async function assertSchedulable(ctx: WorkspaceContext, item: Awaited<ReturnType<typeof getItem>>) {
  if (!ctx.user.emailVerifiedAt) throw new UserError("Verify your email address before scheduling posts.");
  if (!item.socialAccount) throw new UserError("Choose a social account first.");
  if (["published", "publishing"].includes(item.status)) throw new UserError("This post has already been published.");
  if (ctx.workspace.requireApproval && !["approved", "scheduled", "failed"].includes(item.status)) {
    throw new UserError("This workspace requires approval before scheduling. Submit it for review first.");
  }
  if (item.status === "failed" && ctx.workspace.requireApproval && !item.approvedAt) throw new UserError("This post needs approval first.");
  const route = publishRoute(item.socialAccount, item.format);
  if (route.mode === "blocked") throw new UserError(route.reason);
  const errors = validateForPlatform({
    platform: item.socialAccount.platform,
    format: item.format,
    hook: item.hook,
    caption: item.caption,
    cta: item.cta,
    hashtags: stringList(item.hashtags),
    mediaCount: stringList(item.mediaAssetIds).length,
  }).filter((v) => v.level === "error");
  if (errors.length) throw new UserError(errors.map((e) => e.message).join(" "));
}

export async function scheduleAt(ctx: WorkspaceContext, id: string, when: Date) {
  const item = await getItem(ctx, id);
  await assertSchedulable(ctx, item);
  const firstTime = item.status !== "scheduled";
  if (firstTime) await assertCan(ctx.workspace.id, { meter: "post_scheduled" });
  await db.contentItem.update({ where: { id }, data: { status: "scheduled", scheduledAt: when, lastError: null } });
  // Idempotency key includes the exact time: rescheduling creates a new job and the old one becomes a no-op.
  await enqueue("publish_content", `publish:${id}:${when.toISOString()}`, { contentId: id, scheduledAt: when.toISOString() }, { runAt: when, workspaceId: ctx.workspace.id, rearm: true });
  if (firstTime) await recordUsage(ctx.workspace.id, ctx.user.id, "post_scheduled", { contentId: id });
  await activity(id, ctx.user.id, firstTime ? "scheduled" : "rescheduled", when.toISOString());
  return item;
}

