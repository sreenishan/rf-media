"use server";

import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { workspaceAction, UserError } from "@/lib/action";
import { toJson } from "@/lib/json";
import { logAudit, notify } from "@/lib/activity";
import { loadBrandContext } from "@/lib/brand-context";
import { outlineTopics } from "@/lib/ai/plan-outline";
import { aiLimit, assertCan, usageThisMonth } from "@/lib/billing/entitlements";
import { bestTimeFor } from "@/lib/analytics/queries";
import { WINDOWS } from "@/lib/analytics/best-time";
import { enqueue } from "@/lib/jobs/queue";
import { runPlanDrafts } from "@/lib/jobs/runner";
import { scheduleAt } from "@/lib/content-schedule";
import { dayKey, zonedWallTimeToUtc } from "@/lib/time";
import { FORMATS } from "@/lib/platforms";
import { GOALS } from "@/lib/content";
import {
  HASHTAG_PREFS,
  MAX_POSTS_PER_DAY,
  PLAN_CATEGORIES,
  addDays,
  assignTopics,
  planSlots,
  slotReason,
  type OutlineEntry,
  type PlanCategory,
  type PlanSettings,
} from "@/lib/content-plan";

const planSchema = z.object({
  name: z.string().trim().max(80).default(""),
  accountIds: z.array(z.string().uuid()).min(1, "Choose at least one account.").max(4, "Choose up to 4 accounts."),
  days: z.union([z.literal(7), z.literal(15), z.literal(30)]),
  startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a start date"),
  postsPerDay: z.number().int().min(1).max(MAX_POSTS_PER_DAY),
  categories: z.array(z.string().min(1).max(60)).min(1, "Choose at least one category.").max(10),
  goal: z.enum(GOALS.map((g) => g.value) as [string, ...string[]]),
  tone: z.string().min(1).max(40),
  language: z.string().min(1).max(40),
  format: z.enum(["auto", ...FORMATS]),
  length: z.enum(["short", "medium", "long"]).default("medium"),
  hashtags: z.enum(HASHTAG_PREFS.map((h) => h.value) as [HashtagValue, ...HashtagValue[]]),
  cta: z.string().trim().max(200).default(""),
  times: z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use times like 09:30")).max(MAX_POSTS_PER_DAY).default([]),
  notes: z.string().trim().max(500).default(""),
  campaignId: z.string().uuid().nullable().optional(),
});
type HashtagValue = (typeof HASHTAG_PREFS)[number]["value"];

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
  const ws = ctx.workspace.id;
  const tz = ctx.workspace.timezone;
  const ent = await assertCan(ws, { meter: "ai_generation", write: true });
  const today = dayKey(new Date(), tz);
  if (input.startDate < today) throw new UserError("Start today or later.");
  if (input.startDate > addDays(today, 180)) throw new UserError("Start within the next six months.");

  const accounts = await db.socialAccount.findMany({ where: { id: { in: input.accountIds }, workspaceId: ws, connectionStatus: { not: "disconnected" } } });
  if (accounts.length !== new Set(input.accountIds).size) throw new UserError("Choose accounts from this workspace.");
  if (input.campaignId && !(await db.campaign.count({ where: { id: input.campaignId, workspaceId: ws } }))) throw new UserError("That campaign doesn't exist.");

  // Categories: presets by key, or the workspace's own content pillars ("pillar:<id>").
  const pillarIds = input.categories.filter((c) => c.startsWith("pillar:")).map((c) => c.slice(7));
  const pillars = pillarIds.length ? await db.contentPillar.findMany({ where: { workspaceId: ws, id: { in: pillarIds } } }) : [];
  const categories: PlanCategory[] = input.categories.flatMap((key): PlanCategory[] => {
    if (key.startsWith("pillar:")) {
      const p = pillars.find((x) => x.id === key.slice(7));
      return p ? [{ key, label: p.name, hint: p.description || `a post for the “${p.name}” content pillar`, pillarId: p.id }] : [];
    }
    const preset = PLAN_CATEGORIES.find((c) => c.key === key);
    return preset ? [{ ...preset }] : [];
  });
  if (!categories.length) throw new UserError("Choose at least one category.");

  const best = await bestTimeFor(ws, { accountIds: accounts.map((a) => a.id), timeZone: tz });
  const bestSlots = best.status === "ok" ? best.recommendations.map((r) => ({ day: r.day, hour: WINDOWS[r.window]!.start })) : [];
  const soonest = Date.now() + 10 * 60_000;
  const slots = planSlots({
    startDate: input.startDate,
    days: input.days,
    postsPerDay: input.postsPerDay,
    accounts: accounts.map((a) => ({ id: a.id, platform: a.platform })),
    format: input.format,
    categories,
    times: input.times,
    best: bestSlots,
  })
    .map((s) => ({ ...s, at: zonedWallTimeToUtc(`${s.date}T${s.time}`, tz) }))
    // Today's slots that have already passed (or are minutes away) are left out.
    .filter((s) => s.at.getTime() >= soonest)
    .map((s, index) => ({ ...s, index }));
  if (!slots.length) throw new UserError("Every time in this plan has already passed. Start tomorrow or choose later times.");

  const used = await usageThisMonth(ws, "ai_generation");
  const left = Math.max(0, aiLimit(ent.plan) - used);
  if (slots.length > left) {
    throw new UserError(`This plan needs ${slots.length} AI drafts and you have ${left} left this month. Choose fewer days, accounts or posts per day.`);
  }

  const brand = await loadBrandContext(ws);
  const recent = await db.contentItem.findMany({
    where: { workspaceId: ws, createdAt: { gte: new Date(Date.now() - 60 * 86400_000) } },
    select: { title: true },
    orderBy: { createdAt: "desc" },
    take: 80,
  });
  const recentTitles = recent.map((r) => r.title).filter(Boolean);
  const goalLabel = GOALS.find((g) => g.value === input.goal)?.label ?? input.goal;
  const aiTopics = await outlineTopics(slots, brand, { goal: goalLabel, notes: input.notes, recentTitles });
  const topics = assignTopics(slots, aiTopics, brand.productsServices, recentTitles);

  const planId = randomUUID();
  const outline: OutlineEntry[] = slots.map((s, i) => ({
    id: randomUUID(),
    title: topics[i]!.title,
    angle: topics[i]!.angle,
    category: s.category.label,
    pillarId: s.category.pillarId ?? null,
    why: slotReason(s),
    source: topics[i]!.source,
  }));
  const settings: PlanSettings = {
    accountIds: accounts.map((a) => a.id),
    categories: input.categories,
    goal: input.goal,
    tone: input.tone,
    language: input.language,
    format: input.format,
    length: input.length,
    hashtags: input.hashtags,
    cta: input.cta,
    times: input.times,
    notes: input.notes,
    campaignId: input.campaignId ?? null,
    outline,
  };
  const name = input.name || `${input.days}-day plan from ${new Date(`${input.startDate}T12:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })}`;

  await db.$transaction([
    db.contentPlan.create({ data: { id: planId, workspaceId: ws, createdById: ctx.user.id, name, startDate: input.startDate, days: input.days, postsPerDay: input.postsPerDay, settings: toJson(settings) } }),
    db.contentItem.createMany({
      data: slots.map((s, i) => ({
        id: outline[i]!.id,
        workspaceId: ws,
        createdById: ctx.user.id,
        socialAccountId: s.accountId,
        campaignId: input.campaignId ?? null,
        contentPillarId: s.category.pillarId ?? null,
        contentPlanId: planId,
        title: outline[i]!.title,
        goal: input.goal,
        format: s.format,
        status: "idea",
        scheduledAt: s.at,
        aiAssisted: true,
      })),
    }),
  ]);
  for (const o of outline) await enqueue("generate_plan_post", `plan-draft:${o.id}`, { contentId: o.id }, { workspaceId: ws, maxAttempts: 3 });
  await logAudit(ws, ctx.user.id, "content_plan.created", "content_plan", planId, { posts: slots.length, days: input.days });
  draftInBackground();
  revalidatePath("/app", "layout");
  return { ok: true, message: `Plan created with ${slots.length} posts. Drafts are being written now.`, data: { id: planId } };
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

