"use server";

import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { workspaceAction, UserError } from "@/lib/action";
import { logAudit, notify } from "@/lib/activity";
import { assertCan } from "@/lib/billing/entitlements";
import { enqueue } from "@/lib/jobs/queue";
import { runPlanDrafts } from "@/lib/jobs/runner";
import { scheduleAt } from "@/lib/content-schedule";
import { createPlanFromInput, planSchema } from "@/lib/content-plan-create";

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
  const { planId, posts } = await createPlanFromInput({ id: ctx.workspace.id, timezone: ctx.workspace.timezone }, ctx.user.id, input);
  const ws = ctx.workspace.id;
  await logAudit(ws, ctx.user.id, "content_plan.created", "content_plan", planId, { posts, days: input.days });
  draftInBackground();
  revalidatePath("/app", "layout");
  return { ok: true, message: `Plan created with ${posts} posts. Drafts are being written now.`, data: { id: planId } };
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
  await assertCan(ctx.workspace.id, { meter: "ai_generation", write: true });
  const failed = await db.contentItem.findMany({ where: { contentPlanId: id, workspaceId: ctx.workspace.id, status: "idea", lastError: { not: null } }, select: { id: true } });
  if (!failed.length) return { ok: true, message: "Nothing to retry." };
  await db.contentItem.updateMany({ where: { id: { in: failed.map((f) => f.id) } }, data: { lastError: null } });
  for (const f of failed) await enqueue("generate_plan_post", `plan-draft:${f.id}`, { contentId: f.id }, { workspaceId: ctx.workspace.id, maxAttempts: 3, rearm: true });
  draftInBackground();
  revalidatePath(`/app/studio/plan/${id}`);
  return { ok: true, message: `Retrying ${failed.length} draft${failed.length === 1 ? "" : "s"}.` };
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
