import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { db } from "@/lib/db";
import { UserError } from "@/lib/action";
import { toJson } from "@/lib/json";
import { loadBrandContext } from "@/lib/brand-context";
import { outlineTopics } from "@/lib/ai/plan-outline";
import { aiCreditsLeft, assertCan, recordUsage } from "@/lib/billing/entitlements";
import { bestTimeFor } from "@/lib/analytics/queries";
import { WINDOWS } from "@/lib/analytics/best-time";
import { enqueue } from "@/lib/jobs/queue";
import { notify } from "@/lib/activity";
import { dayKey, postZone, zonedWallTimeToUtc } from "@/lib/time";
import { FORMATS } from "@/lib/platforms";
import { GOALS } from "@/lib/content";
import {
  HASHTAG_PREFS,
  MAX_POSTS_PER_DAY,
  PLAN_BATCH_LEAD_DAYS,
  PLAN_BATCH_POSTS,
  PLAN_CATEGORIES,
  addDays,
  assignTopics,
  parsePlanSettings,
  planSlots,
  takeBatch,
  slotReason,
  type BestSlot,
  type OutlineEntry,
  type PlanCategory,
  type PlanSettings,
} from "@/lib/content-plan";

export const planSchema = z.object({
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
  videos: z.boolean().default(false),
  length: z.enum(["short", "medium", "long"]).default("medium"),
  hashtags: z.enum(HASHTAG_PREFS.map((h) => h.value) as [HashtagValue, ...HashtagValue[]]),
  cta: z.string().trim().max(200).default(""),
  times: z.array(z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use times like 09:30")).max(MAX_POSTS_PER_DAY).default([]),
  notes: z.string().trim().max(500).default(""),
  campaignId: z.string().uuid().nullable().optional(),
});
type HashtagValue = (typeof HASHTAG_PREFS)[number]["value"];

export type PlanInput = z.infer<typeof planSchema>;

/**
 * Each account's best windows, from its own posts grouped by weekday and hour in its own time zone
 * (postZone), so "Tue 6-9 pm" is its audience's Tuesday evening. An account without enough data gets none.
 */
export async function bestSlotsByAccount(workspaceId: string, accounts: { id: string; timezone: string | null }[], workspaceTimeZone: string): Promise<Map<string, BestSlot[]>> {
  const entries = await Promise.all(
    accounts.map(async (a) => {
      const best = await bestTimeFor(workspaceId, { accountIds: [a.id], timeZone: postZone(a, workspaceTimeZone) });
      const slots = best.status === "ok" ? best.recommendations.map((r) => ({ day: r.day, hour: WINDOWS[r.window]!.start })) : [];
      return [a.id, slots] as const;
    }),
  );
  return new Map(entries);
}

/** A plan's resolved accounts and categories, and every one of its post slots still ahead (with its moment). */
async function planSlotsFor(
  ws: string,
  tz: string,
  input: { accountIds: string[]; categories: string[]; startDate: string; days: number; postsPerDay: number; format: string; videos: boolean; times: string[] },
  opts: { strict: boolean },
) {
  const accounts = await db.socialAccount.findMany({ where: { id: { in: input.accountIds }, workspaceId: ws, connectionStatus: { not: "disconnected" } } });
  if (opts.strict && accounts.length !== new Set(input.accountIds).size) throw new UserError("Choose accounts from this workspace.");
  // In the plan's own order, so a later batch rotates categories exactly as the first did.
  accounts.sort((a, b) => input.accountIds.indexOf(a.id) - input.accountIds.indexOf(b.id));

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

  const best = await bestSlotsByAccount(ws, accounts, tz);
  const zoneOf = new Map(accounts.map((a) => [a.id, postZone(a, tz)]));
  const soonest = Date.now() + 10 * 60_000;
  const slots = planSlots({
    startDate: input.startDate,
    days: input.days,
    postsPerDay: input.postsPerDay,
    accounts: accounts.map((a) => ({ id: a.id, platform: a.platform, best: best.get(a.id) })),
    format: input.format,
    videos: input.videos,
    categories,
    times: input.times,
  })
    // A slot is its account's local date and time, so it becomes a moment in that account's zone.
    .map((s) => ({ ...s, at: zonedWallTimeToUtc(`${s.date}T${s.time}`, zoneOf.get(s.accountId)!) }))
    // Times that have already passed (or are minutes away) are left out.
    .filter((s) => s.at.getTime() >= soonest);
  return { categories, slots };
}

type Slot = Awaited<ReturnType<typeof planSlotsFor>>["slots"][number];

/** Topics for a batch: the AI outline when there's a generation to spare after the drafts, else templates. */
async function batchOutline(ws: string, userId: string, slots: Slot[], left: number, ctx: { goal: string; notes: string; earlierTitles?: string[] }): Promise<OutlineEntry[]> {
  const brand = await loadBrandContext(ws);
  const recent = await db.contentItem.findMany({
    where: { workspaceId: ws, createdAt: { gte: new Date(Date.now() - 60 * 86400_000) } },
    select: { title: true },
    orderBy: { createdAt: "desc" },
    take: 80,
  });
  const recentTitles = [...new Set([...(ctx.earlierTitles ?? []), ...recent.map((r) => r.title)])].filter(Boolean);
  const goalLabel = GOALS.find((g) => g.value === ctx.goal)?.label ?? ctx.goal;
  const indexed = slots.map((s, index) => ({ ...s, index }));
  // The AI outline is one more generation: only when there's one to spare after the drafts, otherwise
  // template topics, so the outline never takes a generation a draft needs.
  const outlined = left > slots.length ? await outlineTopics(indexed, brand, { goal: goalLabel, notes: ctx.notes, recentTitles }) : { topics: [], ai: null };
  if (outlined.ai) await recordUsage(ws, userId, "ai_generation", { ...outlined.ai, kind: "plan_outline" });
  const topics = assignTopics(indexed, outlined.topics, brand.productsServices, recentTitles);
  return indexed.map((s, i) => ({
    id: randomUUID(),
    title: topics[i]!.title,
    angle: topics[i]!.angle,
    category: s.category.label,
    pillarId: s.category.pillarId ?? null,
    why: slotReason(s),
    source: topics[i]!.source,
  }));
}

/** The placeholder posts ("ideas") for a batch's slots. */
function placeholders(ws: string, userId: string, planId: string, campaignId: string | null, goal: string, slots: Slot[], outline: OutlineEntry[]) {
  return slots.map((s, i) => ({
    id: outline[i]!.id,
    workspaceId: ws,
    createdById: userId,
    socialAccountId: s.accountId,
    campaignId,
    contentPillarId: s.category.pillarId ?? null,
    contentPlanId: planId,
    title: outline[i]!.title,
    goal,
    format: s.format,
    status: "idea",
    scheduledAt: s.at,
    aiAssisted: true,
  }));
}

/**
 * Creates a plan: its posts appear as placeholders on their dates, then AI drafts are written in the
 * background through the job queue (retried on failure, never published by this). A long plan's posts
 * are made in batches of whole days (PLAN_BATCH_POSTS): the first now, the rest by runPlanBatches a few
 * days before they're due, so every day of the plan gets its posts.
 * Used by the plan form and by auto-continue (which passes `continuedFromId`).
 * The start date counts in the workspace's days; each post's date and time are its account's own
 * (postZone), so a plan's "10:00" is 10:00 for every account's audience.
 */
export async function createPlanFromInput(
  workspace: { id: string; timezone: string },
  userId: string,
  input: PlanInput,
  opts: { continuedFromId?: string; autoContinue?: boolean } = {},
): Promise<{ planId: string; posts: number }> {
  const ws = workspace.id;
  const tz = workspace.timezone;
  const ent = await assertCan(ws, { meter: "ai_generation", write: true });
  const today = dayKey(new Date(), tz);
  if (input.startDate < today) throw new UserError("Start today or later.");
  if (input.startDate > addDays(today, 180)) throw new UserError("Start within the next six months.");

  const { categories, slots: all } = await planSlotsFor(ws, tz, input, { strict: true });
  if (input.campaignId && !(await db.campaign.count({ where: { id: input.campaignId, workspaceId: ws } }))) throw new UserError("That campaign doesn't exist.");
  if (!categories.length) throw new UserError("Choose at least one category.");
  if (!all.length) throw new UserError("Every time in this plan has already passed. Start tomorrow or choose later times.");
  const { slots, next } = takeBatch(all);

  // Every post's draft is one AI generation, set aside (lib/billing/entitlements) from the moment its job is
  // queued. Generations other plans have set aside aren't free, so two plans can't both count on them.
  const { left, reserved } = await aiCreditsLeft(ws, ent.plan);
  if (slots.length > left) {
    const setAside = reserved ? ` (${reserved} more are set aside for posts other plans are still writing)` : "";
    const firstDays = next ? ` for its first ${new Set(slots.map((s) => s.date)).size} days` : "";
    throw new UserError(`This plan needs ${slots.length} AI drafts${firstDays} and you have ${left} left this month${setAside}. Choose fewer days, accounts or posts per day.`);
  }

  const outline = await batchOutline(ws, userId, slots, left, { goal: input.goal, notes: input.notes });
  const planId = randomUUID();
  const settings: PlanSettings = {
    accountIds: input.accountIds,
    categories: input.categories,
    goal: input.goal,
    tone: input.tone,
    language: input.language,
    format: input.format,
    videos: input.videos,
    length: input.length,
    hashtags: input.hashtags,
    cta: input.cta,
    times: input.times,
    notes: input.notes,
    campaignId: input.campaignId ?? null,
    outline,
    batchEnd: next,
    batchNote: null,
  };
  const name = input.name || `${input.days}-day plan from ${new Date(`${input.startDate}T12:00:00Z`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" })}`;

  await db.$transaction([
    db.contentPlan.create({ data: { id: planId, workspaceId: ws, createdById: userId, continuedFromId: opts.continuedFromId ?? null, autoContinue: opts.autoContinue ?? false, name, startDate: input.startDate, days: input.days, postsPerDay: input.postsPerDay, settings: toJson(settings) } }),
    db.contentItem.createMany({ data: placeholders(ws, userId, planId, input.campaignId ?? null, input.goal, slots, outline) }),
  ]);
  for (const o of outline) await enqueue("generate_plan_post", `plan-draft:${o.id}`, { contentId: o.id }, { workspaceId: ws, maxAttempts: 3 });
  return { planId, posts: slots.length };
}

/**
 * Plans made before batches stopped at 60 posts, short of their last days: their missing days start the
 * day after their last post (in the workspace's days). Null when the plan isn't one of those.
 */
async function legacyBatchEnd(plan: { id: string; startDate: string; days: number }, settings: PlanSettings, tz: string): Promise<string | null> {
  if (settings.batchEnd !== undefined || settings.outline.length < PLAN_BATCH_POSTS) return null;
  const last = await db.contentItem.findFirst({ where: { contentPlanId: plan.id, scheduledAt: { not: null } }, orderBy: { scheduledAt: "desc" }, select: { scheduledAt: true } });
  if (!last?.scheduledAt) return null;
  const next = addDays(dayKey(last.scheduledAt, tz), 1);
  return next < addDays(plan.startDate, plan.days) ? next : null;
}

export type BatchOutcome = "made" | "not due" | "complete" | "held";

/**
 * Makes a plan's next batch of posts when it's due: PLAN_BATCH_LEAD_DAYS before the posts made so far
 * run out. When it can't (no AI generations left, billing, the plan's owner left), the plan keeps the
 * reason, owners and admins are told once, and later scheduler runs try again. Short on generations, it
 * makes the days it has generations for, soonest first.
 */
export async function makeNextPlanBatch(planId: string, now = new Date()): Promise<BatchOutcome> {
  const plan = await db.contentPlan.findUnique({ where: { id: planId }, include: { workspace: { select: { timezone: true } } } });
  if (!plan) return "complete";
  const tz = plan.workspace.timezone;
  const settings = parsePlanSettings(plan.settings);
  const batchEnd = settings.batchEnd === undefined ? await legacyBatchEnd(plan, settings, tz) : settings.batchEnd;
  if (!batchEnd) return "complete";
  if (dayKey(now, tz) < addDays(batchEnd, -PLAN_BATCH_LEAD_DAYS)) return "not due";

  // Only over the settings this run read: a run that loses a race with another changes nothing.
  const save = async (patch: Partial<PlanSettings>) =>
    (await db.contentPlan.updateMany({ where: { id: plan.id, settings: plan.settings }, data: { settings: toJson({ ...settings, ...patch }) } })).count === 1;
  const hold = async (reason: string): Promise<BatchOutcome> => {
    if (settings.batchNote === reason) return "held";
    if (await save({ batchEnd, batchNote: reason })) {
      await notify(plan.workspaceId, { userIds: [plan.createdById], roles: ["owner", "admin"] }, {
        type: "automation",
        title: `Couldn't add the next posts to “${plan.name}”`.slice(0, 200),
        body: reason.slice(0, 500),
        link: `/app/studio/plan/${plan.id}`,
      });
    }
    return "held";
  };

  const member = await db.workspaceMember.findFirst({ where: { workspaceId: plan.workspaceId, userId: plan.createdById, status: "active" } });
  if (!member) return hold("The person who set up this plan is no longer in the workspace, so its later days weren't planned. Make a new plan for them.");
  let ent;
  try {
    ent = await assertCan(plan.workspaceId, { write: true });
  } catch (err) {
    if (err instanceof UserError) return hold(err.message);
    throw err;
  }
  const { categories, slots: all } = await planSlotsFor(
    plan.workspaceId,
    tz,
    { accountIds: settings.accountIds, categories: settings.categories, startDate: plan.startDate, days: plan.days, postsPerDay: plan.postsPerDay, format: settings.format, videos: settings.videos, times: settings.times },
    { strict: false },
  );
  const remaining = all.filter((s) => s.date >= batchEnd);
  if (!remaining.length) {
    await save({ batchEnd: null, batchNote: null });
    return "complete";
  }
  if (!categories.length) return hold("This plan's categories no longer exist, so its later days weren't planned.");

  const { left } = await aiCreditsLeft(plan.workspaceId, ent.plan);
  const { slots, next } = takeBatch(remaining, Math.min(PLAN_BATCH_POSTS, left));
  if (!slots.length) {
    const need = takeBatch(remaining).slots;
    return hold(
      `The next ${new Set(need.map((s) => s.date)).size} days of this plan need ${need.length} AI drafts and you have ${left} left this month. They're added as soon as there's room: upgrade or wait for the monthly reset.`,
    );
  }

  const outline = await batchOutline(plan.workspaceId, plan.createdById, slots, left, { goal: settings.goal, notes: settings.notes, earlierTitles: settings.outline.map((o) => o.title) });
  const updated: PlanSettings = { ...settings, outline: [...settings.outline, ...outline], batchEnd: next, batchNote: null };
  const made = await db.$transaction(async (tx) => {
    const claimed = await tx.contentPlan.updateMany({ where: { id: plan.id, settings: plan.settings }, data: { settings: toJson(updated) } });
    if (claimed.count !== 1) return false;
    await tx.contentItem.createMany({ data: placeholders(plan.workspaceId, plan.createdById, plan.id, settings.campaignId, settings.goal, slots, outline) });
    return true;
  });
  if (!made) return "not due";
  for (const o of outline) await enqueue("generate_plan_post", `plan-draft:${o.id}`, { contentId: o.id }, { workspaceId: plan.workspaceId, maxAttempts: 3 });
  return "made";
}

/**
 * Scheduler step: makes the next batch of posts for plans whose posts so far run out within
 * PLAN_BATCH_LEAD_DAYS. At most `limit` batches per run (each can make one AI outline call).
 */
export async function runPlanBatches(opts: { now?: Date; limit?: number } = {}) {
  const now = opts.now ?? new Date();
  const utcToday = now.toISOString().slice(0, 10);
  // Plans still running: none is longer than 30 days, and a couple of days' margin covers every time zone.
  const plans = await db.contentPlan.findMany({ where: { startDate: { gte: addDays(utcToday, -32) } }, select: { id: true, startDate: true, days: true }, orderBy: { startDate: "asc" } });
  let made = 0;
  for (const plan of plans) {
    if (made >= (opts.limit ?? 1)) break;
    if (addDays(plan.startDate, plan.days) < addDays(utcToday, -1)) continue;
    try {
      if ((await makeNextPlanBatch(plan.id, now)) === "made") made++;
    } catch (err) {
      // Each plan on its own: one that fails is logged and tried again next run.
      console.error("[plan] couldn't make the next batch", plan.id, err instanceof Error ? err.message : err);
    }
  }
  return { planBatches: made };
}
