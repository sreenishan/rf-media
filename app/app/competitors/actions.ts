"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { parseTypedNumber } from "@/lib/parse-number";
import { db } from "@/lib/db";
import { workspaceAction, UserError } from "@/lib/action";
import { assertCan, getEntitlements } from "@/lib/billing/entitlements";
import { platformSchema } from "@/lib/validation";
import { parseJson, toJson } from "@/lib/json";

export type Observation = {
  observedAt: string;
  postsLast30: number | null;
  themes: string[];
  formats: string[];
  typicalLikes: number | null;
  typicalComments: number | null;
  notes: string;
  by: string;
};

const competitorSchema = z.object({
  id: z.string().uuid().optional(),
  platform: platformSchema,
  handle: z.string().trim().min(2, "Enter the public handle").max(80),
  url: z.string().trim().max(300).refine((v) => v === "" || /^https?:\/\//.test(v), "Use a full URL").default(""),
  notes: z.string().trim().max(1000).default(""),
});

export const saveCompetitor = workspaceAction("insights.manage", competitorSchema, async (c, ctx) => {
  await assertCan(ctx.workspace.id, { feature: "competitors" });
  if (c.id) {
    const res = await db.competitor.updateMany({ where: { id: c.id, workspaceId: ctx.workspace.id }, data: { platform: c.platform, handle: c.handle, url: c.url, notes: c.notes } });
    if (!res.count) throw new UserError("Competitor not found.");
  } else {
    const ent = await getEntitlements(ctx.workspace.id);
    const count = await db.competitor.count({ where: { workspaceId: ctx.workspace.id } });
    if (count >= ent.plan.limits.competitors) throw new UserError(`Your plan tracks up to ${ent.plan.limits.competitors} competitors.`);
    await db.competitor.create({ data: { workspaceId: ctx.workspace.id, platform: c.platform, handle: c.handle.replace(/^@?/, "@"), url: c.url, notes: c.notes, publicDataJson: toJson({ observations: [] }) } });
  }
  revalidatePath("/app/competitors");
  return { ok: true, message: "Saved." };
});

export const deleteCompetitor = workspaceAction("insights.manage", z.object({ id: z.string().uuid() }), async ({ id }, ctx) => {
  const res = await db.competitor.deleteMany({ where: { id, workspaceId: ctx.workspace.id } });
  if (!res.count) throw new UserError("Competitor not found.");
  revalidatePath("/app/competitors");
  return { ok: true, message: "Removed." };
});

const num = z.preprocess(parseTypedNumber, z.number({ message: "Enter a whole number, e.g. 12 or 1,200" }).int("Enter a whole number").min(0).max(10_000_000).nullable());

export const logObservation = workspaceAction(
  "insights.manage",
  z.object({
    id: z.string().uuid(),
    postsLast30: num,
    themes: z.array(z.string().trim().min(1).max(40)).max(15).default([]),
    formats: z.array(z.string().max(20)).max(9).default([]),
    typicalLikes: num,
    typicalComments: num,
    notes: z.string().trim().max(1000).default(""),
  }),
  async ({ id, ...o }, ctx) => {
    await assertCan(ctx.workspace.id, { feature: "competitors" });
    const c = await db.competitor.findFirst({ where: { id, workspaceId: ctx.workspace.id } });
    if (!c) throw new UserError("Competitor not found.");
    const data = parseJson<{ observations: Observation[] }>(c.publicDataJson, { observations: [] });
    const obs: Observation = { ...o, observedAt: new Date().toISOString(), by: ctx.user.name };
    data.observations = [obs, ...(data.observations ?? [])].slice(0, 24);
    await db.competitor.update({ where: { id }, data: { publicDataJson: toJson(data), lastAnalyzedAt: new Date() } });
    revalidatePath("/app/competitors");
    return { ok: true, message: "Observation saved." };
  },
);
