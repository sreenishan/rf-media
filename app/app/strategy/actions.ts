"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { workspaceAction, UserError } from "@/lib/action";
import { assertCan } from "@/lib/billing/entitlements";
import { generateWeeklyPlan, type ProposedItem } from "@/lib/strategy";
import { groupBy } from "@/lib/analytics/metrics";
import { bestTimeFor, loadPosts } from "@/lib/analytics/queries";
import { WINDOWS } from "@/lib/analytics/best-time";
import { getPlatform } from "@/lib/platforms";
import { stringList } from "@/lib/json";
import { dayKey, zonedWallTimeToUtc } from "@/lib/time";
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
  z.object({ weekStart: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), postsPerWeek: z.number().int().min(1).max(7), accountIds: z.array(z.string().uuid()).min(1, "Choose at least one account") }),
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
    const best = await bestTimeFor(ws, { accountIds: accounts.map((a) => a.id), timeZone: tz });
    const weekEnd = zonedWallTimeToUtc(`${input.weekStart}T00:00`, tz);
    const existing = await db.contentItem.findMany({
      where: { workspaceId: ws, OR: [{ createdAt: { gte: new Date(Date.now() - 60 * 86400_000) } }, { scheduledAt: { gte: weekEnd, lt: new Date(weekEnd.getTime() + 7 * 86400_000) } }] },
      select: { title: true, hook: true, scheduledAt: true },
    });
    const items = generateWeeklyPlan({
      weekStart: input.weekStart,
      postsPerWeek: input.postsPerWeek,
      accounts: accounts.map((a) => {
        const fm = groupBy(posts.filter((p) => p.socialAccountId === a.id), (p) => p.format).filter((f) => f.posts >= 3);
        return { id: a.id, platform: a.platform, formats: getPlatform(a.platform).formats, bestFormat: fm[0]?.key ?? null };
      }),
      pillars: pillars.map((p) => {
        const g = byPillar.find((b) => b.key === p.id);
        return { id: p.id, name: p.name, objective: p.objective, engagementRate: g?.engagementRate ?? null, posts: g?.posts ?? 0 };
      }),
      bestSlots: best.status === "ok" ? best.recommendations.map((r) => ({ day: r.day, hour: WINDOWS[r.window]!.start })) : [],
      products: stringList(brand?.productsServices),
      existingTitles: existing.map((e) => e.title || e.hook).filter(Boolean),
      existingDays: existing.filter((e) => e.scheduledAt).map((e) => dayKey(e.scheduledAt!, tz)),
    });
    return { ok: true, data: { items } };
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
    const valid = await db.socialAccount.count({ where: { workspaceId: ws, id: { in: [...new Set(items.map((i) => i.accountId))] } } });
    if (valid !== new Set(items.map((i) => i.accountId)).size) throw new UserError("Unknown account in plan.");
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
          scheduledAt: zonedWallTimeToUtc(`${i.date}T${i.time}`, ctx.workspace.timezone),
        },
      });
      await db.contentActivity.create({ data: { contentItemId: created.id, actorUserId: ctx.user.id, action: "created", note: "Added from the weekly plan." } });
    }
    revalidatePath("/app", "layout");
    return { ok: true, message: `Added ${items.length} ideas to your calendar.` };
  },
);
