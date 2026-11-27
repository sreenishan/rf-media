"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { workspaceAction, UserError } from "@/lib/action";
import { logAudit, notify } from "@/lib/activity";
import { aiCreditsLeft, assertCan, recordUsage } from "@/lib/billing/entitlements";
import { enqueue } from "@/lib/jobs/queue";
import { runPlanDrafts } from "@/lib/jobs/runner";
import { scheduleAt } from "@/lib/content-schedule";
import { createPlanFromInput, planSchema } from "@/lib/content-plan-create";
import { loadBrandContext } from "@/lib/brand-context";
import { structuredCall } from "@/lib/ai/structured";
import { AiBusyError } from "@/lib/ai/generate";
import { SLIDES_SYSTEM, buildSlidesPrompt, slidesSchema, toEditorSlides } from "@/lib/ai/slides";
import { PLAN_VIDEO_SCENES, fallbackScenes, needsPlanVideo, planVideoTopic } from "@/lib/plan-video";
import { stringList, toJson } from "@/lib/json";
import { parsePlanSettings } from "@/lib/content-plan";

const idSchema = z.object({ id: z.string().uuid() });

/** Draft posts for the plan in the background, after the response is sent. */
function draftInBackground() {
  after(() => runPlanDrafts({ budgetMs: 40_000 }).catch((err) => console.error("[plan] drafting failed", err instanceof Error ? err.message : err)));
}

/**
 * Creates a plan: every post appears at once as a placeholder on its date, then AI drafts are
 * written in the background through the job queue (retried on failure, never published).
 */
export const createContentPlan = workspaceAction("content.create", planSchema, async (input, ctx) => {
  // Fully automatic mode: plans keep going on their own (the next period is planned before this one ends).
  const automatic = ctx.workspace.automationMode === "automatic" && !ctx.workspace.requireApproval;
  const { planId, posts } = await createPlanFromInput({ id: ctx.workspace.id, timezone: ctx.workspace.timezone }, ctx.user.id, input, { autoContinue: automatic });
  const ws = ctx.workspace.id;
  await logAudit(ws, ctx.user.id, "content_plan.created", "content_plan", planId, { posts, days: input.days });
  draftInBackground();
  revalidatePath("/app", "layout");
  return { ok: true, message: automatic ? `Plan created with ${posts} posts. They're written, illustrated and scheduled automatically.` : `Plan created with ${posts} posts. Drafts are being written now.`, data: { id: planId } };
});

async function getPlan(ctx: { workspace: { id: string } }, id: string) {
  const plan = await db.contentPlan.findFirst({ where: { id, workspaceId: ctx.workspace.id } });
  if (!plan) throw new UserError("This plan no longer exists.");
  return plan;
}

/** Called while the plan page is open: keeps drafting moving even before the next scheduler run. */
export const continuePlanDrafts = workspaceAction("content.create", idSchema, async ({ id }, ctx) => {
  await getPlan(ctx, id);
  const due = await db.job.count({ where: { type: "generate_plan_post", status: "queued", runAt: { lte: new Date() }, workspaceId: ctx.workspace.id } });
  if (due) draftInBackground();
  return { ok: true };
});

/** Re-queues drafts that failed every attempt. Nothing that was already drafted or edited is touched. */
export const retryPlanDrafts = workspaceAction("content.create", idSchema, async ({ id }, ctx) => {
  await getPlan(ctx, id);
  const ent = await assertCan(ctx.workspace.id, { meter: "ai_generation", write: true });
  const stopped = await db.contentItem.findMany({
    where: { contentPlanId: id, workspaceId: ctx.workspace.id, status: "idea", lastError: { not: null } },
    select: { id: true },
    orderBy: { scheduledAt: "asc" },
  });
  if (!stopped.length) return { ok: true, message: "Nothing to retry." };
  // Each retried draft sets aside one AI generation, so retry only as many as there's room for (soonest
  // first): the rest keep their reason instead of failing again on the limit.
  const { left } = await aiCreditsLeft(ctx.workspace.id, ent.plan);
  const failed = stopped.slice(0, left);
  await db.contentItem.updateMany({ where: { id: { in: failed.map((f) => f.id) } }, data: { lastError: null } });
  for (const f of failed) await enqueue("generate_plan_post", `plan-draft:${f.id}`, { contentId: f.id }, { workspaceId: ctx.workspace.id, maxAttempts: 3, rearm: true });
  draftInBackground();
  revalidatePath(`/app/studio/plan/${id}`);
  const rest = stopped.length - failed.length;
  const more = rest ? ` ${rest} more need${rest === 1 ? "s" : ""} AI generations you don't have left this month.` : "";
  return { ok: true, message: `Retrying ${failed.length} draft${failed.length === 1 ? "" : "s"}.${more}` };
});

/** Sends every finished draft in the plan for approval (approval mode). */
export const submitPlanForReview = workspaceAction("content.create", idSchema, async ({ id }, ctx) => {
  const plan = await getPlan(ctx, id);
  const drafts = await db.contentItem.findMany({ where: { contentPlanId: id, workspaceId: ctx.workspace.id, status: "draft" }, select: { id: true, caption: true, hook: true } });
  const ready = drafts.filter((d) => d.caption.trim() || d.hook.trim());
  if (!ready.length) throw new UserError("No finished drafts to send yet.");
  await db.contentItem.updateMany({ where: { id: { in: ready.map((d) => d.id) }, status: "draft" }, data: { status: "review", rejectionReason: null } });
  await db.contentActivity.createMany({ data: ready.map((d) => ({ contentItemId: d.id, actorUserId: ctx.user.id, action: "submitted", note: `Sent with the plan “${plan.name}”.` })) });
  await notify(ctx.workspace.id, { roles: ["owner", "admin", "approver", "client"] }, {
    type: "approval_requested",
    title: `${ready.length} posts waiting for approval`,
    body: `${ctx.user.name} sent the plan “${plan.name}” for approval.`,
    link: `/app/approvals`,
  });
  revalidatePath("/app", "layout");
  return { ok: true, message: `Sent ${ready.length} post${ready.length === 1 ? "" : "s"} for approval.` };
});

/**
 * Schedules every post in the plan that's ready, at its planned time, with the same checks as
 * scheduling one post (approval, platform limits, email verification, plan limits). Posts that
 * can't be scheduled are left as they are and counted.
 */
export const schedulePlan = workspaceAction("content.publish", idSchema, async ({ id }, ctx) => {
  await getPlan(ctx, id);
  const statuses = ctx.workspace.requireApproval ? ["approved"] : ["draft", "approved"];
  const items = await db.contentItem.findMany({
    where: { contentPlanId: id, workspaceId: ctx.workspace.id, status: { in: statuses } },
    select: { id: true, scheduledAt: true },
    orderBy: { scheduledAt: "asc" },
  });
  if (!items.length) {
    throw new UserError(ctx.workspace.requireApproval ? "No approved posts to schedule yet. Your workspace requires approval first." : "No drafts ready to schedule yet.");
  }
  let scheduled = 0;
  const problems: string[] = [];
  for (const item of items) {
    if (!item.scheduledAt || item.scheduledAt.getTime() < Date.now() + 60_000) {
      problems.push("its planned time has passed (pick a new time in the editor)");
      continue;
    }
    try {
      await scheduleAt(ctx, item.id, item.scheduledAt);
      scheduled++;
    } catch (err) {
      if (!(err instanceof UserError)) throw err;
      problems.push(err.message);
      // Account-wide problems (email not verified, plan limit) would repeat for every post.
      if (/verify your email|plan|upgrade/i.test(err.message)) break;
    }
  }
  await logAudit(ctx.workspace.id, ctx.user.id, "content_plan.scheduled", "content_plan", id, { scheduled, skipped: items.length - scheduled });
  revalidatePath("/app", "layout");
  const skipped = items.length - scheduled;
  const reason = problems[0] ? ` First reason: ${problems[0]}` : "";
  if (!scheduled) throw new UserError(`None of the posts could be scheduled.${reason}`);
  return {
    ok: true,
    message: skipped ? `Scheduled ${scheduled} of ${items.length} posts. ${skipped} need attention.${reason}` : `Scheduled ${scheduled} post${scheduled === 1 ? "" : "s"}.`,
  };
});

/** Deletes the plan and its posts that aren't scheduled or published. Scheduled and published posts stay. */
export const deletePlan = workspaceAction("content.create", idSchema, async ({ id }, ctx) => {
  const plan = await getPlan(ctx, id);
  const removable = ["idea", "draft", "review", "approved", "cancelled"];
  const removed = await db.contentItem.deleteMany({ where: { contentPlanId: id, workspaceId: ctx.workspace.id, status: { in: removable } } });
  await db.contentItem.updateMany({ where: { contentPlanId: id, workspaceId: ctx.workspace.id }, data: { contentPlanId: null } });
  await db.contentPlan.delete({ where: { id: plan.id } });
  await logAudit(ctx.workspace.id, ctx.user.id, "content_plan.deleted", "content_plan", id, { removed: removed.count });
  revalidatePath("/app", "layout");
  return { ok: true, message: `Plan deleted with ${removed.count} unscheduled post${removed.count === 1 ? "" : "s"}.` };
});


/** Turns auto-continue on or off for a plan: the next period is created a few days before this one ends. */
export const setPlanAutoContinue = workspaceAction("content.create", z.object({ id: z.string().uuid(), enabled: z.boolean() }), async ({ id, enabled }, ctx) => {
  const plan = await getPlan(ctx, id);
  if (enabled && plan.nextPlanId) throw new UserError("This plan has already been continued. Turn it on for the newest plan instead.");
  if (enabled) await assertCan(ctx.workspace.id, { write: true });
  await db.contentPlan.update({ where: { id }, data: { autoContinue: enabled, autoContinueNote: null } });
  await logAudit(ctx.workspace.id, ctx.user.id, enabled ? "content_plan.auto_continue_on" : "content_plan.auto_continue_off", "content_plan", id);
  revalidatePath(`/app/studio/plan/${id}`);
  revalidatePath("/app/automation");
  return { ok: true, message: enabled ? "The next period will be planned automatically a few days before this one ends." : "Auto-continue is off for this plan." };
});

async function getPlanVideoPost(ctx: { workspace: { id: string } }, planId: string, contentId: string) {
  const item = await db.contentItem.findFirst({ where: { id: contentId, contentPlanId: planId, workspaceId: ctx.workspace.id } });
  if (!item) throw new UserError("This post is no longer in the plan.");
  if (!needsPlanVideo({ format: item.format, status: item.status, mediaAssetIds: stringList(item.mediaAssetIds) })) {
    throw new UserError("This post doesn't need a video any more (it has media, or it's approved, scheduled or published).");
  }
  return item;
}

const videoPostSchema = z.object({ planId: z.string().uuid(), contentId: z.string().uuid() });

/** The words for a plan post's video: the AI writes the scenes from the post's own text, or they're taken from it. */
export const writePlanVideo = workspaceAction("content.create", videoPostSchema, async ({ planId, contentId }, ctx) => {
  const item = await getPlanVideoPost(ctx, planId, contentId);
  const post = { title: item.title, hook: item.hook, caption: item.caption, cta: item.cta };
  await assertCan(ctx.workspace.id, { write: true });
  // Out of AI generations this month: the scenes are taken from the post's own text instead.
  const aiAllowed = await assertCan(ctx.workspace.id, { meter: "ai_generation" }).then(
    () => true,
    (err) => {
      if (err instanceof UserError) return false;
      throw err;
    },
  );
  const brand = await loadBrandContext(ctx.workspace.id);
  const { language } = parsePlanSettings((await getPlan(ctx, planId)).settings);
  let res = null;
  try {
    if (aiAllowed) res = await structuredCall(slidesSchema, SLIDES_SYSTEM, buildSlidesPrompt(brand, { topic: planVideoTopic(post), mode: "video", count: PLAN_VIDEO_SCENES, language }), {
      maxTokens: 2000,
      timeoutMs: 45_000,
      label: "plan-video",
    });
  } catch (err) {
    if (err instanceof AiBusyError) throw new UserError("The AI service is busy. Wait a minute, then make the videos again.");
    throw err;
  }
  const slides = res ? toEditorSlides(res.data, "video", PLAN_VIDEO_SCENES) : [];
  if (res && slides.length) {
    await recordUsage(ctx.workspace.id, ctx.user.id, "ai_generation", { provider: res.provider, model: res.model, kind: "plan_video", contentPlanId: planId });
    return { ok: true, data: { slides, ai: true } };
  }
  const fallback = fallbackScenes(post);
  if (!fallback.length) throw new UserError("This post has no text to make a video from yet.");
  return { ok: true, data: { slides: fallback, ai: false } };
});

/** Puts a video made on the plan page on its post. Only a post that still has no media gets it. */
export const attachPlanVideo = workspaceAction(
  "content.create",
  videoPostSchema.extend({ mediaAssetId: z.string().uuid(), altText: z.string().max(1500).default("") }),
  async ({ planId, contentId, mediaAssetId, altText }, ctx) => {
    await assertCan(ctx.workspace.id, { write: true });
    const item = await getPlanVideoPost(ctx, planId, contentId);
    const asset = await db.mediaAsset.findFirst({ where: { id: mediaAssetId, workspaceId: ctx.workspace.id }, select: { mimeType: true } });
    if (!asset?.mimeType.startsWith("video/")) throw new UserError("That video is no longer in your media library.");
    // Only if nobody changed the post meanwhile (status and media as read).
    const res = await db.contentItem.updateMany({
      where: { id: item.id, status: item.status, mediaAssetIds: item.mediaAssetIds },
      data: { mediaAssetIds: toJson([mediaAssetId]), altText: item.altText || altText },
    });
    if (res.count !== 1) throw new UserError("Someone changed this post just now, so the video wasn't added. Open the post to add it.");
    await db.contentActivity.create({ data: { contentItemId: item.id, actorUserId: ctx.user.id, action: "edited", note: "Video made and added on the plan page." } });
    revalidatePath(`/app/studio/plan/${planId}`);
    revalidatePath(`/app/studio/${item.id}`);
    return { ok: true };
  },
);
