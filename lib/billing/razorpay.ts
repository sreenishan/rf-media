import "server-only";
import { createHmac } from "node:crypto";
import { env } from "@/lib/env";
import { safeEqual } from "@/lib/crypto";
import type { PlanId } from "@/lib/billing/plans";

/**
 * Razorpay Subscriptions boundary (official REST API, server-side only).
 *
 * Requires plans created in the Razorpay dashboard and their IDs set as env vars:
 *   RAZORPAY_PLAN_STARTER_MONTHLY, RAZORPAY_PLAN_STARTER_ANNUAL,
 *   RAZORPAY_PLAN_GROWTH_MONTHLY,  RAZORPAY_PLAN_GROWTH_ANNUAL,
 *   RAZORPAY_PLAN_AGENCY_MONTHLY,  RAZORPAY_PLAN_AGENCY_ANNUAL
 * Checkout uses Razorpay's hosted subscription page (`short_url`), so no card data touches this app.
 */

const API = "https://api.razorpay.com/v1";
export type Interval = "monthly" | "annual";

export function razorpayConfigured(): boolean {
  return Boolean(env.RAZORPAY_KEY_ID && env.RAZORPAY_KEY_SECRET);
}

export function razorpayPlanId(plan: PlanId, interval: Interval): string | null {
  return process.env[`RAZORPAY_PLAN_${plan.toUpperCase()}_${interval.toUpperCase()}`] || null;
}

async function call<T>(method: "GET" | "POST" | "PATCH", path: string, body?: unknown): Promise<T> {
  const auth = Buffer.from(`${env.RAZORPAY_KEY_ID}:${env.RAZORPAY_KEY_SECRET}`).toString("base64");
  const res = await fetch(`${API}${path}`, {
    method,
    headers: { Authorization: `Basic ${auth}`, "Content-Type": "application/json" },
    body: body ? JSON.stringify(body) : undefined,
    cache: "no-store",
  });
  const data = (await res.json().catch(() => ({}))) as T & { error?: { description?: string } };
  if (!res.ok) {
    console.error("[razorpay] API error", res.status, data?.error?.description);
    throw new Error(`Razorpay error (${res.status})`);
  }
  return data;
}

export type RazorpaySubscription = { id: string; status: string; short_url?: string; current_start?: number | null; current_end?: number | null };

export async function createSubscription(input: { plan: PlanId; interval: Interval; workspaceId: string; email: string }) {
  const planId = razorpayPlanId(input.plan, input.interval);
  if (!planId) throw new Error(`Razorpay plan ID not configured for ${input.plan}/${input.interval}`);
  return call<RazorpaySubscription>("POST", "/subscriptions", {
    plan_id: planId,
    total_count: input.interval === "monthly" ? 120 : 10,
    customer_notify: 1,
    notes: { workspace_id: input.workspaceId, plan_id: input.plan, interval: input.interval, email: input.email },
  });
}

/** Change plan on an existing subscription, effective immediately (Razorpay prorates). */
export async function changeSubscriptionPlan(subscriptionId: string, plan: PlanId, interval: Interval) {
  const planId = razorpayPlanId(plan, interval);
  if (!planId) throw new Error(`Razorpay plan ID not configured for ${plan}/${interval}`);
  return call<RazorpaySubscription>("PATCH", `/subscriptions/${subscriptionId}`, { plan_id: planId, schedule_change_at: "now", customer_notify: 1 });
}

export async function cancelSubscription(subscriptionId: string, atCycleEnd = true) {
  return call<RazorpaySubscription>("POST", `/subscriptions/${subscriptionId}/cancel`, { cancel_at_cycle_end: atCycleEnd ? 1 : 0 });
}

/** Verifies X-Razorpay-Signature: hex HMAC-SHA256 of the raw request body with the webhook secret. */
export function verifyWebhookSignature(rawBody: string, signature: string | null, secret: string): boolean {
  if (!signature) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest("hex");
  return safeEqual(expected, signature);
}
