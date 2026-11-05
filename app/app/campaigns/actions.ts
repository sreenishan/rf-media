"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { workspaceAction, UserError } from "@/lib/action";
import { assertCan } from "@/lib/billing/entitlements";
import { logAudit } from "@/lib/activity";
import { shortCode } from "@/lib/crypto";
import { buildUtmUrl } from "@/lib/utm";
import { toJson } from "@/lib/json";
import { parseTypedNumber } from "@/lib/parse-number";

const CAMPAIGN_STATUSES = ["planned", "active", "completed", "archived"] as const;
const OBJECTIVES = ["awareness", "engagement", "leads", "sales", "retention"] as const;

const optionalDate = z
  .string()
  .optional()
  .nullable()
  .transform((v) => (v ? new Date(v) : null))
  .refine((d) => d === null || !Number.isNaN(d.getTime()), "Enter a valid date");

const campaignSchema = z
  .object({
    id: z.string().uuid().optional(),
    name: z.string().trim().min(2, "Enter a campaign name").max(120),
    objective: z.enum(OBJECTIVES),
    description: z.string().trim().max(1000).default(""),
    startDate: optionalDate,
    endDate: optionalDate,
    status: z.enum(CAMPAIGN_STATUSES).default("planned"),
    spendAmount: z
      .union([z.number(), z.string()])
      .nullable()
      .optional()
      .transform((v) => parseTypedNumber(v))
      .refine((v) => v === null || (Number.isFinite(v) && v >= 0 && v <= 1_000_000_000), "Enter an amount in rupees, e.g. 5000 or 5,000"),
  })
  .refine((v) => !v.startDate || !v.endDate || v.endDate >= v.startDate, { message: "End date must be after the start date", path: ["endDate"] });

export const saveCampaign = workspaceAction("revenue.manage", campaignSchema, async (input, ctx) => {
  const { id, ...data } = input;
  if (id) {
    const updated = await db.campaign.updateMany({ where: { id, workspaceId: ctx.workspace.id }, data });
    if (updated.count === 0) throw new UserError("Campaign not found.");
    await logAudit(ctx.workspace.id, ctx.user.id, "campaign.updated", "campaign", id);
    revalidatePath("/app/campaigns");
    return { ok: true, message: "Campaign updated", data: { id } };
  }
  await assertCan(ctx.workspace.id, { feature: "campaigns", write: true });
  const campaign = await db.campaign.create({ data: { ...data, workspaceId: ctx.workspace.id } });
  await logAudit(ctx.workspace.id, ctx.user.id, "campaign.created", "campaign", campaign.id, { name: campaign.name });
  revalidatePath("/app/campaigns");
  return { ok: true, message: "Campaign created", data: { id: campaign.id } };
});

export const setCampaignStatus = workspaceAction(
  "revenue.manage",
  z.object({ id: z.string().uuid(), status: z.enum(CAMPAIGN_STATUSES) }),
  async ({ id, status }, ctx) => {
    const updated = await db.campaign.updateMany({ where: { id, workspaceId: ctx.workspace.id }, data: { status } });
    if (updated.count === 0) throw new UserError("Campaign not found.");
    await logAudit(ctx.workspace.id, ctx.user.id, `campaign.${status}`, "campaign", id);
    revalidatePath("/app/campaigns");
    return { ok: true, message: status === "archived" ? "Campaign archived" : "Campaign updated" };
  },
);

const linkSchema = z.object({
  campaignId: z.string().uuid().nullable().optional(),
  label: z.string().trim().min(1, "Give the link a label").max(120),
  destinationUrl: z
    .string()
    .trim()
    .max(2000)
    .refine((v) => {
      try {
        const u = new URL(v);
        return u.protocol === "https:" || u.protocol === "http:";
      } catch {
        return false;
      }
    }, "Enter a full URL starting with https://"),
  utm: z.object({
    source: z.string().trim().min(1, "Required").max(80),
    medium: z.string().trim().min(1, "Required").max(80),
    campaign: z.string().trim().min(1, "Required").max(120),
    content: z.string().trim().max(120).default(""),
    term: z.string().trim().max(120).default(""),
  }),
});

export const createTrackedLink = workspaceAction("revenue.manage", linkSchema, async (input, ctx) => {
  await assertCan(ctx.workspace.id, { feature: "campaigns", write: true });
  if (input.campaignId) {
    const c = await db.campaign.findFirst({ where: { id: input.campaignId, workspaceId: ctx.workspace.id } });
    if (!c) throw new UserError("Campaign not found.");
  }
  // Validate the UTM URL can be built (throws on invalid URL).
  buildUtmUrl(input.destinationUrl, input.utm);
  let trackingCode = shortCode();
  for (let i = 0; i < 5 && (await db.trackedLink.findUnique({ where: { trackingCode } })); i++) trackingCode = shortCode();
  const link = await db.trackedLink.create({
    data: {
      workspaceId: ctx.workspace.id,
      campaignId: input.campaignId ?? null,
      label: input.label,
      destinationUrl: input.destinationUrl,
      trackingCode,
      utmParameters: toJson(input.utm),
    },
  });
  await logAudit(ctx.workspace.id, ctx.user.id, "tracked_link.created", "tracked_link", link.id, { label: link.label });
  revalidatePath("/app/campaigns");
  return { ok: true, message: "Tracked link created", data: { id: link.id, trackingCode } };
});

export const deleteTrackedLink = workspaceAction("revenue.manage", z.object({ id: z.string().uuid() }), async ({ id }, ctx) => {
  const deleted = await db.trackedLink.deleteMany({ where: { id, workspaceId: ctx.workspace.id } });
  if (deleted.count === 0) throw new UserError("Link not found.");
  await logAudit(ctx.workspace.id, ctx.user.id, "tracked_link.deleted", "tracked_link", id);
  revalidatePath("/app/campaigns");
  return { ok: true, message: "Link deleted. Its short URL no longer redirects." };
});
