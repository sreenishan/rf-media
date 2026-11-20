"use server";

import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { workspaceAction, UserError } from "@/lib/action";
import { logAudit } from "@/lib/activity";
import { decryptSecret, encryptSecret, randomToken } from "@/lib/crypto";
import { toJson } from "@/lib/json";
import { assertCan } from "@/lib/billing/entitlements";
import { enqueue } from "@/lib/jobs/queue";
import { ownJobs, runDueJobs } from "@/lib/jobs/runner";
import { leadPayload, MAX_ATTEMPTS, MAX_ENDPOINTS, WEBHOOK_EVENTS, webhookUrlProblem } from "@/lib/webhooks";

// Module-level schemas: inline functions inside an exported action's arguments would be compiled as
// server actions in a "use server" file.
const EVENT_VALUES = WEBHOOK_EVENTS.map((e) => e.value) as [string, ...string[]];
const createSchema = z.object({
  url: z
    .string()
    .trim()
    .max(500)
    .refine((v) => webhookUrlProblem(v) === null, (v) => ({ message: webhookUrlProblem(v) ?? "Invalid URL" })),
  events: z.array(z.enum(EVENT_VALUES)).min(1, "Choose at least one event"),
});
const idSchema = z.object({ id: z.string().uuid() });
const toggleSchema = z.object({ id: z.string().uuid(), active: z.boolean() });

function done(message: string) {
  revalidatePath("/app/settings");
  return { ok: true as const, message };
}

/** Start delivering after the response is sent, instead of waiting for the next scheduler call. */
function deliverSoon(workspaceId: string) {
  after(() => runDueJobs(5, ownJobs(workspaceId, "deliver_webhook")).then(() => undefined).catch(() => undefined));
}

export const createWebhook = workspaceAction("workspace.manage", createSchema, async (input, ctx) => {
  await assertCan(ctx.workspace.id, { feature: "leads", write: true });
  if ((await db.webhookEndpoint.count({ where: { workspaceId: ctx.workspace.id } })) >= MAX_ENDPOINTS) {
    throw new UserError(`You can have up to ${MAX_ENDPOINTS} webhooks per workspace.`);
  }
  const secret = `whsec_${randomToken(24)}`;
  const ep = await db.webhookEndpoint.create({
    data: { workspaceId: ctx.workspace.id, url: input.url.trim(), secretEncrypted: encryptSecret(secret), events: toJson(input.events), createdById: ctx.user.id },
  });
  await logAudit(ctx.workspace.id, ctx.user.id, "webhook.created", "webhook", ep.id, { host: new URL(ep.url).host, events: input.events });
  revalidatePath("/app/settings");
  // The secret is returned once here and can be revealed again by managers later.
  return { ok: true, message: "Webhook added", data: { id: ep.id, secret } };
});

export const revealWebhookSecret = workspaceAction("workspace.manage", idSchema, async ({ id }, ctx) => {
  const ep = await db.webhookEndpoint.findFirst({ where: { id, workspaceId: ctx.workspace.id } });
  if (!ep) throw new UserError("Webhook not found.");
  await logAudit(ctx.workspace.id, ctx.user.id, "webhook.secret_viewed", "webhook", id);
  return { ok: true, data: { secret: decryptSecret(ep.secretEncrypted) } };
});

export const setWebhookActive = workspaceAction("workspace.manage", toggleSchema, async ({ id, active }, ctx) => {
  const r = await db.webhookEndpoint.updateMany({ where: { id, workspaceId: ctx.workspace.id }, data: { active } });
  if (r.count === 0) throw new UserError("Webhook not found.");
  await logAudit(ctx.workspace.id, ctx.user.id, active ? "webhook.resumed" : "webhook.paused", "webhook", id);
  return done(active ? "Webhook turned on" : "Webhook paused");
});

export const deleteWebhook = workspaceAction("workspace.manage", idSchema, async ({ id }, ctx) => {
  const r = await db.webhookEndpoint.deleteMany({ where: { id, workspaceId: ctx.workspace.id } });
  if (r.count === 0) throw new UserError("Webhook not found.");
  await logAudit(ctx.workspace.id, ctx.user.id, "webhook.deleted", "webhook", id);
  return done("Webhook deleted");
});

/** Sends a sample lead so the receiver (e.g. Zapier) can learn the fields. Clearly marked as a test. */
export const sendTestWebhook = workspaceAction("workspace.manage", idSchema, async ({ id }, ctx) => {
  const ep = await db.webhookEndpoint.findFirst({ where: { id, workspaceId: ctx.workspace.id } });
  if (!ep) throw new UserError("Webhook not found.");
  const deliveryId = randomUUID();
  const now = new Date();
  const payload = {
    ...leadPayload("lead.created", deliveryId, { id: ctx.workspace.id, name: ctx.workspace.name }, {
      id: "00000000-0000-0000-0000-000000000000",
      name: "Test Lead (sample)",
      contact: "test@example.com",
      source: "instagram",
      status: "new",
      valueAmount: 1500,
      currency: "INR",
      notes: "Sample sent from RF Media settings. Not a real lead.",
      createdAt: now,
      updatedAt: now,
      campaign: null,
      trackedLink: null,
    }),
    test: true,
  };
  await db.webhookDelivery.create({ data: { id: deliveryId, endpointId: ep.id, workspaceId: ctx.workspace.id, event: "lead.created", payload: JSON.stringify(payload) } });
  await enqueue("deliver_webhook", `webhook:${deliveryId}`, { deliveryId }, { workspaceId: ctx.workspace.id, maxAttempts: 1 });
  deliverSoon(ctx.workspace.id);
  return done("Test sent. Refresh in a few seconds to see the result.");
});

export const retryWebhookDelivery = workspaceAction("workspace.manage", idSchema, async ({ id }, ctx) => {
  const d = await db.webhookDelivery.findFirst({ where: { id, workspaceId: ctx.workspace.id } });
  if (!d) throw new UserError("Delivery not found.");
  if (d.status === "succeeded") throw new UserError("This delivery already succeeded.");
  await db.webhookDelivery.update({ where: { id }, data: { status: "pending", attempts: 0 } });
  await enqueue("deliver_webhook", `webhook:${id}`, { deliveryId: id }, { workspaceId: ctx.workspace.id, maxAttempts: MAX_ATTEMPTS, rearm: true });
  deliverSoon(ctx.workspace.id);
  return done("Retrying now");
});
