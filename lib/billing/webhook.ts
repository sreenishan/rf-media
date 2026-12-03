/**
 * Pure Razorpay webhook → subscription state transitions (no I/O), so it can be unit-tested.
 * Reference: https://razorpay.com/docs/webhooks/ (subscription.* and payment.* events).
 */

export const GRACE_DAYS = 7;

/** Events that mean the subscription itself is live and paid for: only these may replace the workspace's current one. */
export const LIVE_EVENTS = new Set(["subscription.activated", "subscription.charged", "subscription.resumed"]);

export type RazorpayWebhook = {
  event: string;
  created_at?: number;
  payload?: {
    subscription?: { entity?: { id?: string; plan_id?: string; status?: string; current_start?: number | null; current_end?: number | null; notes?: Record<string, string> } };
    payment?: { entity?: { id?: string; amount?: number; currency?: string; status?: string; invoice_id?: string | null; subscription_id?: string | null; notes?: Record<string, string> } };
  };
};

export type SubscriptionPatch = {
  status?: "active" | "past_due" | "canceled";
  currentPeriodStart?: Date;
  currentPeriodEnd?: Date;
  graceUntil?: Date | null;
  cancelAtPeriodEnd?: boolean;
  planId?: string;
  interval?: "monthly" | "annual";
};

export type WebhookOutcome = {
  /** Provider subscription id the event refers to, used to find the workspace. */
  providerSubscriptionId: string | null;
  /** Workspace id from subscription notes, if we set it at creation. */
  workspaceId: string | null;
  patch: SubscriptionPatch | null;
  invoice: { providerInvoiceId: string | null; amount: number; currency: string; status: "paid" | "failed" } | null;
  notification: { title: string; body: string } | null;
};

const fromUnix = (s: number | null | undefined) => (typeof s === "number" && s > 0 ? new Date(s * 1000) : undefined);

/**
 * `planOf` maps a Razorpay plan ID to ours (planFromRazorpayPlanId). The subscription's current plan_id
 * wins over the plan in its notes, which only record what was chosen at checkout: otherwise a plan
 * change would revert at the next charge.
 */
export function applyRazorpayEvent(
  evt: RazorpayWebhook,
  now: Date = new Date(),
  planOf: (razorpayPlan: string | undefined) => { planId: string; interval: "monthly" | "annual" } | null = () => null,
): WebhookOutcome {
  const sub = evt.payload?.subscription?.entity;
  const pay = evt.payload?.payment?.entity;
  const notes = sub?.notes ?? pay?.notes ?? {};
  const base: WebhookOutcome = {
    providerSubscriptionId: sub?.id ?? pay?.subscription_id ?? null,
    workspaceId: notes.workspace_id ?? null,
    patch: null,
    invoice: null,
    notification: null,
  };
  const period = { currentPeriodStart: fromUnix(sub?.current_start), currentPeriodEnd: fromUnix(sub?.current_end) };
  const periodPatch = Object.fromEntries(Object.entries(period).filter(([, v]) => v)) as SubscriptionPatch;
  const current = planOf(sub?.plan_id);
  const planId = current ? { planId: current.planId, interval: current.interval } : notes.plan_id ? { planId: notes.plan_id } : {};

  switch (evt.event) {
    case "subscription.activated":
    case "subscription.resumed":
      return { ...base, patch: { status: "active", graceUntil: null, ...periodPatch, ...planId }, notification: { title: "Subscription active", body: "Your plan is active. Thanks for subscribing." } };
    case "subscription.charged":
      return {
        ...base,
        patch: { status: "active", graceUntil: null, ...periodPatch, ...planId },
        invoice: pay ? { providerInvoiceId: pay.invoice_id ?? pay.id ?? null, amount: pay.amount ?? 0, currency: pay.currency ?? "INR", status: "paid" } : null,
        notification: { title: "Payment received", body: "Your subscription renewed successfully. A receipt is available in Billing." },
      };
    case "subscription.updated":
      // A plan change (or a new billing date) took effect.
      return Object.keys(planId).length || Object.keys(periodPatch).length
        ? { ...base, patch: { ...periodPatch, ...planId }, notification: current ? { title: "Plan updated", body: "Your plan change has taken effect." } : null }
        : base;
    case "subscription.pending":
      return {
        ...base,
        patch: { status: "past_due", graceUntil: new Date(now.getTime() + GRACE_DAYS * 86400_000) },
        notification: { title: "Payment failed — action needed", body: `We couldn't charge your payment method. Update it within ${GRACE_DAYS} days to avoid interruption.` },
      };
    case "subscription.halted":
      return {
        ...base,
        patch: { status: "past_due", graceUntil: now },
        notification: { title: "Subscription paused", body: "Repeated payment attempts failed. Creating and publishing is paused until billing is updated." },
      };
    case "subscription.cancelled":
    case "subscription.completed":
      return { ...base, patch: { status: "canceled", cancelAtPeriodEnd: false, ...periodPatch }, notification: { title: "Subscription ended", body: "Your subscription has been cancelled. Your data stays available read-only." } };
    case "payment.failed":
      if (!base.providerSubscriptionId) return base;
      return {
        ...base,
        patch: { status: "past_due", graceUntil: new Date(now.getTime() + GRACE_DAYS * 86400_000) },
        invoice: { providerInvoiceId: pay?.id ?? null, amount: pay?.amount ?? 0, currency: pay?.currency ?? "INR", status: "failed" },
        notification: { title: "Payment failed — action needed", body: `We couldn't charge your payment method. You have a ${GRACE_DAYS}-day grace period.` },
      };
    default:
      return base;
  }
}
