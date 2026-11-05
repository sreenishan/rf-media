import "server-only";
import { randomUUID } from "node:crypto";
import { lookup } from "node:dns/promises";
import { db } from "@/lib/db";
import { decryptSecret } from "@/lib/crypto";
import { enqueue } from "@/lib/jobs/queue";
import { stringList } from "@/lib/json";
import { getEntitlements } from "@/lib/billing/entitlements";
import { isPrivateAddress, leadPayload, MAX_ATTEMPTS, signPayload, webhookUrlProblem, type WebhookEvent } from "@/lib/webhooks";

const TIMEOUT_MS = 10_000;

/** Thrown for a delivery failure; `retryable` decides whether the job queue tries again. */
export class WebhookError extends Error {
  constructor(message: string, readonly retryable: boolean) {
    super(message);
  }
}

/**
 * Queues one delivery per active endpoint subscribed to the event. Never throws: a webhook problem
 * must not block saving a lead.
 */
export async function emitLeadEvent(workspaceId: string, event: WebhookEvent, leadId: string, snapshot?: Parameters<typeof leadPayload>[3]) {
  try {
    const endpoints = (await db.webhookEndpoint.findMany({ where: { workspaceId, active: true } })).filter((e) => stringList(e.events).includes(event));
    if (endpoints.length === 0) return;
    if (!(await getEntitlements(workspaceId)).has("leads")) return;
    const [workspace, lead] = await Promise.all([
      db.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { id: true, name: true } }),
      snapshot ??
        db.lead.findUnique({
          where: { id: leadId },
          include: { campaign: { select: { id: true, name: true } }, trackedLink: { select: { id: true, label: true } } },
        }),
    ]);
    if (!lead) return;
    for (const ep of endpoints) {
      const deliveryId = randomUUID();
      const payload = JSON.stringify(leadPayload(event, deliveryId, workspace, lead));
      await db.webhookDelivery.create({ data: { id: deliveryId, endpointId: ep.id, workspaceId, event, payload } });
      await enqueue("deliver_webhook", `webhook:${deliveryId}`, { deliveryId }, { workspaceId, maxAttempts: MAX_ATTEMPTS });
    }
  } catch (err) {
    console.error("[webhooks] could not queue", event, err instanceof Error ? err.message : err);
  }
}

/** Resolves the host and refuses private addresses, so a public name can't point at internal services. */
async function assertPublicHost(url: string) {
  const problem = webhookUrlProblem(url);
  if (problem) throw new WebhookError(problem, false);
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  const addrs = await lookup(host, { all: true }).catch(() => {
    throw new WebhookError("Couldn't look up the webhook's address", true);
  });
  if (addrs.length === 0 || addrs.some((a) => isPrivateAddress(a.address))) throw new WebhookError("The webhook address points to a private network", false);
}

/** Sends one delivery. Success is any 2xx. 4xx (except 408/429) won't succeed on retry, so they stop. */
export async function deliverWebhook(deliveryId: string) {
  const d = await db.webhookDelivery.findUnique({ where: { id: deliveryId }, include: { endpoint: true } });
  if (!d) return "skipped: delivery deleted";
  if (d.status === "succeeded") return "skipped: already delivered";
  if (!d.endpoint.active) {
    await db.webhookDelivery.update({ where: { id: d.id }, data: { status: "dead", lastError: "Endpoint turned off" } });
    return "skipped: endpoint off";
  }
  const attempts = d.attempts + 1;
  try {
    await assertPublicHost(d.endpoint.url);
    const t = Math.floor(Date.now() / 1000);
    const res = await fetch(d.endpoint.url, {
      method: "POST",
      redirect: "manual", // a redirect could lead to an internal address
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: {
        "content-type": "application/json",
        "user-agent": "RF-Media-Webhooks/1.0",
        "x-rf-event": d.event,
        "x-rf-delivery": d.id,
        "x-rf-signature": signPayload(decryptSecret(d.endpoint.secretEncrypted), d.payload, t),
      },
      body: d.payload,
    });
    const body = (await res.text().catch(() => "")).slice(0, 500);
    if (res.ok) {
      await db.webhookDelivery.update({ where: { id: d.id }, data: { status: "succeeded", attempts, responseStatus: res.status, responseBody: body, lastError: null, deliveredAt: new Date() } });
      return `delivered ${res.status}`;
    }
    const retryable = res.status >= 500 || res.status === 408 || res.status === 429;
    const final = !retryable || attempts >= MAX_ATTEMPTS;
    await db.webhookDelivery.update({ where: { id: d.id }, data: { status: final ? "dead" : "failed", attempts, responseStatus: res.status, responseBody: body, lastError: `HTTP ${res.status}` } });
    throw new WebhookError(`HTTP ${res.status}`, retryable);
  } catch (err) {
    if (err instanceof WebhookError && err.message.startsWith("HTTP ")) throw err;
    const message = err instanceof WebhookError ? err.message : err instanceof Error && err.name === "TimeoutError" ? "Timed out after 10 seconds" : "Couldn't connect";
    const retryable = err instanceof WebhookError ? err.retryable : true;
    const final = !retryable || attempts >= MAX_ATTEMPTS;
    await db.webhookDelivery.update({ where: { id: d.id }, data: { status: final ? "dead" : "failed", attempts, lastError: message } });
    throw new WebhookError(message, retryable);
  }
}
