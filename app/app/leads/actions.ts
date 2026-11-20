"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { workspaceAction, UserError } from "@/lib/action";
import { assertCan } from "@/lib/billing/entitlements";
import { logAudit } from "@/lib/activity";
import { parseTypedNumber } from "@/lib/parse-number";
import { after } from "next/server";
import { emitLeadEvent } from "@/lib/webhooks-send";
import { ownJobs, runDueJobs } from "@/lib/jobs/runner";
import type { WebhookEvent } from "@/lib/webhooks";

/** Queue CRM webhooks for a lead change, then start delivering once the response has been sent. */
async function notifyWebhooks(workspaceId: string, event: WebhookEvent, leadId: string, snapshot?: Parameters<typeof emitLeadEvent>[3]) {
  await emitLeadEvent(workspaceId, event, leadId, snapshot);
  after(() => runDueJobs(5, ownJobs(workspaceId, "deliver_webhook")).then(() => undefined).catch(() => undefined));
}

const LEAD_STATUSES = ["new", "contacted", "qualified", "won", "lost"] as const;

const leadSchema = z.object({
  id: z.string().uuid().optional(),
  name: z.string().trim().min(1, "Enter a name").max(120),
  contact: z.string().trim().max(200).default(""),
  source: z.string().trim().min(1).max(60).default("manual"),
  campaignId: z.string().uuid().nullable().optional(),
  trackedLinkId: z.string().uuid().nullable().optional(),
  status: z.enum(LEAD_STATUSES).default("new"),
  valueAmount: z
    .union([z.number(), z.string()])
    .nullable()
    .optional()
    .transform(parseTypedNumber)
    .refine((v) => v === null || (Number.isFinite(v) && v >= 0 && v < 1e10), "Enter a number, e.g. 2500 or 2,500"),
  notes: z.string().trim().max(2000).default(""),
});

async function assertRefs(workspaceId: string, campaignId?: string | null, trackedLinkId?: string | null) {
  if (campaignId && !(await db.campaign.findFirst({ where: { id: campaignId, workspaceId } }))) throw new UserError("Campaign not found.");
  if (trackedLinkId && !(await db.trackedLink.findFirst({ where: { id: trackedLinkId, workspaceId } }))) throw new UserError("Tracked link not found.");
}

export const saveLead = workspaceAction("revenue.manage", leadSchema, async (input, ctx) => {
  const { id, ...data } = input;
  await assertRefs(ctx.workspace.id, data.campaignId, data.trackedLinkId);
  const payload = { ...data, campaignId: data.campaignId ?? null, trackedLinkId: data.trackedLinkId ?? null, currency: "INR" };
  if (id) {
    const updated = await db.lead.updateMany({ where: { id, workspaceId: ctx.workspace.id }, data: payload });
    if (updated.count === 0) throw new UserError("Lead not found.");
    await logAudit(ctx.workspace.id, ctx.user.id, "lead.updated", "lead", id);
    await notifyWebhooks(ctx.workspace.id, "lead.updated", id);
    revalidatePath("/app/leads");
    return { ok: true, message: "Lead updated" };
  }
  await assertCan(ctx.workspace.id, { feature: "leads", write: true });
  const lead = await db.lead.create({ data: { ...payload, workspaceId: ctx.workspace.id } });
  await logAudit(ctx.workspace.id, ctx.user.id, "lead.created", "lead", lead.id);
  await notifyWebhooks(ctx.workspace.id, "lead.created", lead.id);
  revalidatePath("/app/leads");
  return { ok: true, message: "Lead added" };
});

export const setLeadStatus = workspaceAction(
  "revenue.manage",
  z.object({ id: z.string().uuid(), status: z.enum(LEAD_STATUSES) }),
  async ({ id, status }, ctx) => {
    const updated = await db.lead.updateMany({ where: { id, workspaceId: ctx.workspace.id }, data: { status } });
    if (updated.count === 0) throw new UserError("Lead not found.");
    await notifyWebhooks(ctx.workspace.id, "lead.updated", id);
    revalidatePath("/app/leads");
    return { ok: true, message: `Marked as ${status}` };
  },
);

export const deleteLead = workspaceAction("revenue.manage", z.object({ id: z.string().uuid() }), async ({ id }, ctx) => {
  // Captured before deleting, so the webhook can still say which lead was removed.
  const snapshot = await db.lead.findFirst({
    where: { id, workspaceId: ctx.workspace.id },
    include: { campaign: { select: { id: true, name: true } }, trackedLink: { select: { id: true, label: true } } },
  });
  const deleted = await db.lead.deleteMany({ where: { id, workspaceId: ctx.workspace.id } });
  if (deleted.count === 0) throw new UserError("Lead not found.");
  if (snapshot) await notifyWebhooks(ctx.workspace.id, "lead.deleted", id, snapshot);
  await logAudit(ctx.workspace.id, ctx.user.id, "lead.deleted", "lead", id);
  revalidatePath("/app/leads");
  return { ok: true, message: "Lead deleted" };
});
