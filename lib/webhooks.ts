/**
 * Outgoing webhooks (pure parts): events, payload shape, signatures and URL safety rules.
 *
 * Signature header (same scheme as Stripe, so existing verifiers work):
 *   X-RF-Signature: t=<unix seconds>,v1=<hex HMAC-SHA256 of "<t>.<raw body>" with the endpoint secret>
 * Receivers should check the HMAC and reject timestamps older than 5 minutes.
 */
import { createHmac, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";

import type { WebhookEvent } from "@/lib/webhooks-events";
export { WEBHOOK_EVENTS, type WebhookEvent } from "@/lib/webhooks-events";
export const MAX_ENDPOINTS = 5;
export const MAX_ATTEMPTS = 6; // first try + 5 retries over ~1.5 hours (job queue backoff)
export const SIGNATURE_TOLERANCE_S = 300;

export type LeadForWebhook = {
  id: string;
  name: string;
  contact: string;
  source: string;
  status: string;
  valueAmount: number | null;
  currency: string;
  notes: string;
  createdAt: Date;
  updatedAt: Date;
  campaign: { id: string; name: string } | null;
  trackedLink: { id: string; label: string } | null;
};

/** Flat, CRM-friendly lead fields (Zapier and Make map these straight onto CRM fields). */
export function leadPayload(event: WebhookEvent, deliveryId: string, workspace: { id: string; name: string }, lead: LeadForWebhook, at = new Date()) {
  return {
    id: deliveryId,
    event,
    created_at: at.toISOString(),
    workspace: { id: workspace.id, name: workspace.name },
    data: {
      lead: {
        id: lead.id,
        name: lead.name,
        contact: lead.contact,
        source: lead.source,
        status: lead.status,
        value: lead.valueAmount,
        currency: lead.currency,
        notes: lead.notes,
        campaign_id: lead.campaign?.id ?? null,
        campaign_name: lead.campaign?.name ?? null,
        tracked_link_id: lead.trackedLink?.id ?? null,
        tracked_link_label: lead.trackedLink?.label ?? null,
        created_at: lead.createdAt.toISOString(),
        updated_at: lead.updatedAt.toISOString(),
      },
    },
  };
}

export function signPayload(secret: string, body: string, timestamp: number): string {
  const mac = createHmac("sha256", secret).update(`${timestamp}.${body}`).digest("hex");
  return `t=${timestamp},v1=${mac}`;
}

/** Reference verifier (what a receiver does); used in tests and documented for customers. */
export function verifySignature(secret: string, body: string, header: string, nowS = Math.floor(Date.now() / 1000)): boolean {
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=") as [string, string]));
  const t = Number(parts.t);
  if (!parts.v1 || !Number.isFinite(t) || Math.abs(nowS - t) > SIGNATURE_TOLERANCE_S) return false;
  const expected = signPayload(secret, body, t).split("v1=")[1]!;
  const a = Buffer.from(expected);
  const b = Buffer.from(parts.v1);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** True for addresses a webhook must never reach: loopback, private, link-local (cloud metadata), CGNAT, multicast… */
export function isPrivateAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) {
    const [a, b] = ip.split(".").map(Number) as [number, number];
    return (
      a === 0 || a === 10 || a === 127 || a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 198 && (b === 18 || b === 19))
    );
  }
  if (v === 6) {
    const x = ip.toLowerCase();
    if (x === "::" || x === "::1") return true;
    const mapped = x.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateAddress(mapped[1]!);
    return /^(fc|fd|fe8|fe9|fea|feb|ff)/.test(x);
  }
  return true; // not an IP at all: treat as unsafe
}

/** Checks a URL before saving it. DNS is re-checked at delivery time (lib/webhooks-send.ts). */
export function webhookUrlProblem(raw: string): string | null {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return "Enter a full URL starting with https://";
  }
  if (u.protocol !== "https:") return "Webhook URLs must start with https://";
  if (u.username || u.password) return "Don't put a username or password in the URL";
  if (u.port && u.port !== "443") return "Use the standard https port";
  const host = u.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".internal") || !host.includes(".") && !isIP(host)) {
    return "That address isn't reachable from the internet";
  }
  if (isIP(host) && isPrivateAddress(host)) return "That address isn't reachable from the internet";
  return null;
}
