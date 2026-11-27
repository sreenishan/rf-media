import "server-only";
import { cache } from "react";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { featureEnabled, getPlan, type Feature, type Plan } from "@/lib/billing/plans";
import { UserError } from "@/lib/action";

export type Entitlements = {
  plan: Plan;
  status: string; // trialing | active | past_due | canceled | none
  trialDaysLeft: number | null;
  /** True when the subscription lapsed: data stays readable, but creating/publishing is blocked. */
  readOnly: boolean;
  inGrace: boolean;
  periodEnd: Date | null;
  cancelAtPeriodEnd: boolean;
  has: (feature: Feature) => boolean;
};

const GRACE_DAYS = 7;

export const getEntitlements = cache(async (workspaceId: string): Promise<Entitlements> => {
  const sub = await db.subscription.findUnique({ where: { workspaceId } });
  const now = new Date();
  if (!sub) {
    const plan = getPlan("starter");
    return { plan, status: "none", trialDaysLeft: null, readOnly: true, inGrace: false, periodEnd: null, cancelAtPeriodEnd: false, has: () => false };
  }
  const plan = getPlan(sub.planId);
  const expired = sub.currentPeriodEnd < now;
  const inGrace = sub.status === "past_due" && (sub.graceUntil ?? sub.currentPeriodEnd) > now;
  const readOnly =
    (sub.status === "trialing" && expired) ||
    (sub.status === "canceled" && expired) ||
    (sub.status === "past_due" && !inGrace) ||
    // Active subscriptions renew via webhook; if renewal never arrives, allow a grace window.
    (sub.status === "active" && sub.currentPeriodEnd.getTime() + GRACE_DAYS * 86400_000 < now.getTime());
  const trialDaysLeft = sub.status === "trialing" ? Math.max(0, Math.ceil((sub.currentPeriodEnd.getTime() - now.getTime()) / 86400_000)) : null;
  return {
    plan,
    status: sub.status,
    trialDaysLeft,
    readOnly,
    inGrace,
    periodEnd: sub.currentPeriodEnd,
    cancelAtPeriodEnd: sub.cancelAtPeriodEnd,
    has: (feature) => featureEnabled(plan, feature, { trialing: sub.status === "trialing", readOnly }),
  };
});

function monthStart() {
  const d = new Date();
  return new Date(d.getFullYear(), d.getMonth(), 1);
}

export async function usageThisMonth(workspaceId: string, eventType: string) {
  const agg = await db.usageEvent.aggregate({
    where: { workspaceId, eventType, occurredAt: { gte: monthStart() } },
    _sum: { quantity: true },
  });
  return agg._sum.quantity ?? 0;
}

export function aiLimit(plan: Plan) {
  return env.AI_MONTHLY_CREDITS_OVERRIDE ?? plan.limits.aiGenerationsPerMonth;
}

/**
 * AI generations promised to content-plan drafts still waiting to be written (their jobs are queued,
 * deferred or running). A plan is only made when there's room for all its drafts, so these are set
 * aside: other AI use (the automatic fix and photo, the assistant, a new plan) can't take them and
 * leave a plan's later posts stuck as ideas.
 */
export async function aiReservedForPlans(workspaceId: string) {
  return db.job.count({ where: { workspaceId, type: "generate_plan_post", status: { in: ["queued", "running"] } } });
}

/** This month's AI generations: used, set aside for plan drafts, and free for anything else. */
export async function aiCreditsLeft(workspaceId: string, plan: Plan) {
  const [used, reserved] = await Promise.all([usageThisMonth(workspaceId, "ai_generation"), aiReservedForPlans(workspaceId)]);
  return { used, reserved, left: Math.max(0, aiLimit(plan) - used - reserved) };
}

export const AI_SET_ASIDE_MESSAGE =
  "The AI generations left this month are set aside for content-plan posts that are still being written. Upgrade or wait for the monthly reset.";

/** Throws a user-facing error when the workspace can't perform a metered or gated action. */
export async function assertCan(
  workspaceId: string,
  check: {
    feature?: Feature;
    meter?: "ai_generation" | "post_scheduled";
    write?: boolean;
    /** This AI call is a content-plan draft, so it may use a generation set aside for plan drafts. */
    planDraft?: boolean;
  },
) {
  const ent = await getEntitlements(workspaceId);
  if ((check.write || check.meter) && ent.readOnly) {
    throw new UserError("Your plan is inactive. Update billing to continue creating and scheduling content.");
  }
  if (check.feature && !ent.has(check.feature)) {
    throw new UserError(`This feature isn't included in the ${ent.plan.name} plan. Upgrade from Billing to use it.`);
  }
  if (check.meter === "ai_generation") {
    const { used, reserved } = await aiCreditsLeft(workspaceId, ent.plan);
    const limit = aiLimit(ent.plan);
    if (used >= limit) throw new UserError("You've used all AI generations for this month. Upgrade or wait for the monthly reset.");
    if (!check.planDraft && used + reserved >= limit) throw new UserError(AI_SET_ASIDE_MESSAGE);
  }
  if (check.meter === "post_scheduled") {
    const used = await usageThisMonth(workspaceId, "post_scheduled");
    if (used >= ent.plan.limits.scheduledPostsPerMonth) throw new UserError("You've reached this month's scheduled-post limit for your plan.");
  }
  return ent;
}

export async function recordUsage(workspaceId: string, userId: string | null, eventType: string, metadata: Record<string, unknown> = {}, quantity = 1) {
  await db.usageEvent.create({ data: { workspaceId, userId, eventType, quantity, metadata: JSON.stringify(metadata) } });
}
