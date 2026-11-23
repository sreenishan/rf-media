"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { workspaceAction, UserError } from "@/lib/action";
import { assertCan } from "@/lib/billing/entitlements";
import { generateWeeklyPlan, type ProposedItem } from "@/lib/strategy";
import { groupBy } from "@/lib/analytics/metrics";
import { loadPosts } from "@/lib/analytics/queries";
import { bestSlotsByAccount } from "@/lib/content-plan-create";
import { isDateKey } from "@/lib/recurrence";
import { getPlatform } from "@/lib/platforms";
import { stringList } from "@/lib/json";
import { addDaysKey, dayKey, postZone, zonedWallTimeToUtc } from "@/lib/time";
import { formatSchema } from "@/lib/validation";

const pillarSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(2, "Name the pillar").max(60),
  description: z.string().trim().max(300).default(""),
  objective: z.enum(["awareness", "engagement", "followers", "leads", "sales", "retention"]),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/),
  active: z.boolean().default(true),
});

export const savePillar = workspaceAction("content.create", pillarSchema, async (p, ctx) => {
  if (p.id) {
    const res = await db.contentPillar.updateMany({ where: { id: p.id, workspaceId: ctx.workspace.id }, data: { name: p.name, description: p.description, objective: p.objective, color: p.color, active: p.active } });
    if (!res.count) throw new UserError("Pillar not found.");
  } else {
    const count = await db.contentPillar.count({ where: { workspaceId: ctx.workspace.id } });
    if (count >= 12) throw new UserError("Keep it focused — up to 12 pillars per workspace.");
    await db.contentPillar.create({ data: { workspaceId: ctx.workspace.id, name: p.name, description: p.description, objective: p.objective, color: p.color, active: p.active } });
  }
  revalidatePath("/app/strategy");
  return { ok: true, message: "Pillar saved." };
});

export const deletePillar = workspaceAction("content.create", z.object({ id: z.string().uuid() }), async ({ id }, ctx) => {
  const res = await db.contentPillar.deleteMany({ where: { id, workspaceId: ctx.workspace.id } });
  if (!res.count) throw new UserError("Pillar not found.");
  revalidatePath("/app/strategy");
  return { ok: true, message: "Pillar deleted. Posts keep their content but lose the tag." };
});

export const proposeWeek = workspaceAction(
  "content.create",
  // The week runs for 7 days from weekStart, on whatever weekday it falls (generateWeeklyPlan places each weekday by its real date).
  z.object({ weekStart: z.string().refine(isDateKey, "Pick the week's first day"), postsPerWeek: z.number().int().min(1).max(7), accountIds: z.array(z.string().uuid()).min(1, "Choose at least one account") }),
  async (input, ctx) => {
    await assertCan(ctx.workspace.id, { write: true });
    const ws = ctx.workspace.id;
    const tz = ctx.workspace.timezone;
    const [accounts, pillars, brand] = await Promise.all([
      db.socialAccount.findMany({ where: { workspaceId: ws, id: { in: input.accountIds } } }),
      db.contentPillar.findMany({ where: { workspaceId: ws, active: true } }),
      db.brandProfile.findUnique({ where: { workspaceId: ws } }),
    ]);
    if (!accounts.length) throw new UserError("Choose accounts from this workspace.");
    if (!pillars.length) throw new UserError("Add at least one active content pillar first.");
    const posts = await loadPosts(ws, { accountIds: accounts.map((a) => a.id), from: new Date(Date.now() - 90 * 86400_000) });
    const byPillar = groupBy(posts, (p) => p.contentPillarId);
    // Each idea's date and time are its account's local ones, placed in that account's own best windows.
    const best = await bestSlotsByAccount(ws, accounts, tz);
    const zoneOf = new Map(accounts.map((a) => [a.id, postZone(a, tz)]));
    // A day either side of the week: an account in another zone can have a post on its week's first or last day that falls outside it here.
    const weekFrom = zonedWallTimeToUtc(`${addDaysKey(input.weekStart, -1)}T00:00`, tz);
    const weekTo = zonedWallTimeToUtc(`${addDaysKey(input.weekStart, 8)}T00:00`, tz);
    const existing = await db.contentItem.findMany({
      where: { workspaceId: ws, OR: [{ createdAt: { gte: new Date(Date.now() - 60 * 86400_000) } }, { scheduledAt: { gte: weekFrom, lt: weekTo } }] },
      select: { title: true, hook: true, scheduledAt: true },
    });
    const items = generateWeeklyPlan({
      weekStart: input.weekStart,
      postsPerWeek: input.postsPerWeek,
      accounts: accounts.map((a) => {
        const fm = groupBy(posts.filter((p) => p.socialAccountId === a.id), (p) => p.format).filter((f) => f.posts >= 3);
        // Its ideas' dates are its own local ones, so the days that already hold posts are read in its zone too.
        const busyDays = existing.filter((e) => e.scheduledAt).map((e) => dayKey(e.scheduledAt!, zoneOf.get(a.id)!));
        return { id: a.id, platform: a.platform, formats: getPlatform(a.platform).formats, bestFormat: fm[0]?.key ?? null, bestSlots: best.get(a.id), busyDays };
      }),
      pillars: pillars.map((p) => {
        const g = byPillar.find((b) => b.key === p.id);
        return { id: p.id, name: p.name, objective: p.objective, engagementRate: g?.engagementRate ?? null, posts: g?.posts ?? 0 };
      }),
      products: stringList(brand?.productsServices),
      existingTitles: existing.map((e) => e.title || e.hook).filter(Boolean),
      existingDays: existing.filter((e) => e.scheduledAt).map((e) => dayKey(e.scheduledAt!, tz)),
    });
    // The zone each idea's time is in, for the list (adding them to the calendar works it out again on the server).
    return { ok: true, data: { items: items.map((item) => ({ ...item, timeZone: zoneOf.get(item.accountId)! })) } };
  },
);

export const addPlanToCalendar = workspaceAction(
  "content.create",
  z.object({
    items: z
      .array(z.object({ date: z.string(), time: z.string(), accountId: z.string().uuid(), pillarId: z.string().uuid().nullable(), format: formatSchema, goal: z.string().max(40), title: z.string().trim().min(2).max(200) }))
      .min(1)
      .max(14),
  }),
  async ({ items }, ctx) => {
    await assertCan(ctx.workspace.id, { write: true });
    const ws = ctx.workspace.id;
    const ids = [...new Set(items.map((i) => i.accountId))];
    const accounts = await db.socialAccount.findMany({ where: { workspaceId: ws, id: { in: ids } }, select: { id: true, timezone: true } });
    if (accounts.length !== ids.length) throw new UserError("Unknown account in plan.");
    // An idea's date and time are its account's local ones (proposeWeek), so each becomes a moment in that account's zone.
    const zoneOf = new Map(accounts.map((a) => [a.id, postZone(a, ctx.workspace.timezone)]));
    for (const i of items as (ProposedItem & { pillarId: string | null })[]) {
      const created = await db.contentItem.create({
        data: {
          workspaceId: ws,
          createdById: ctx.user.id,
          socialAccountId: i.accountId,
          contentPillarId: i.pillarId,
          format: i.format,
          goal: i.goal,
          title: i.title,
          status: "idea",
          scheduledAt: zonedWallTimeToUtc(`${i.date}T${i.time}`, zoneOf.get(i.accountId)!),
        },
      });
      await db.contentActivity.create({ data: { contentItemId: created.id, actorUserId: ctx.user.id, action: "created", note: "Added from the weekly plan." } });
    }
    revalidatePath("/app", "layout");
    return { ok: true, message: `Added ${items.length} ideas to your calendar.` };
  },
);
