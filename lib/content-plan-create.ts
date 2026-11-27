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
import { dayKey, postZone, zonedWallTimeToUtc } from "@/lib/time";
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

/**
 * Creates a plan: every post appears at once as a placeholder on its date, then AI drafts are
 * written in the background through the job queue (retried on failure, never published by this).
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
    // Today's slots that have already passed (or are minutes away) are left out.
    .filter((s) => s.at.getTime() >= soonest)
    .map((s, index) => ({ ...s, index }));
  if (!slots.length) throw new UserError("Every time in this plan has already passed. Start tomorrow or choose later times.");

  // Every post's draft is one AI generation, set aside (lib/billing/entitlements) from the moment its job is
  // queued. Generations other plans have set aside aren't free, so two plans can't both count on them.
  const { left, reserved } = await aiCreditsLeft(ws, ent.plan);
  if (slots.length > left) {
    const setAside = reserved ? ` (${reserved} more are set aside for posts other plans are still writing)` : "";
    throw new UserError(`This plan needs ${slots.length} AI drafts and you have ${left} left this month${setAside}. Choose fewer days, accounts or posts per day.`);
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
  // The AI outline is one more generation: only when there's one to spare after the drafts, otherwise
  // template topics, so the outline never takes a generation a draft needs.
  const outlined = left > slots.length ? await outlineTopics(slots, brand, { goal: goalLabel, notes: input.notes, recentTitles }) : { topics: [], ai: null };
  if (outlined.ai) await recordUsage(ws, userId, "ai_generation", { ...outlined.ai, kind: "plan_outline" });
  const aiTopics = outlined.topics;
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
    videos: input.videos,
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
    db.contentPlan.create({ data: { id: planId, workspaceId: ws, createdById: userId, continuedFromId: opts.continuedFromId ?? null, autoContinue: opts.autoContinue ?? false, name, startDate: input.startDate, days: input.days, postsPerDay: input.postsPerDay, settings: toJson(settings) } }),
    db.contentItem.createMany({
      data: slots.map((s, i) => ({
        id: outline[i]!.id,
        workspaceId: ws,
        createdById: userId,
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
  return { planId, posts: slots.length };
}
