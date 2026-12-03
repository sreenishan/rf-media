"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { simulatedBillingAllowed } from "@/lib/env";
import { workspaceAction, UserError } from "@/lib/action";
import { logAudit, notify } from "@/lib/activity";
import { PLANS, type PlanId } from "@/lib/billing/plans";
import { razorpayConfigured, createSubscription, changeSubscriptionPlan, cancelSubscription as rzpCancel } from "@/lib/billing/razorpay";

const checkoutSchema = z.object({ planId: z.enum(["starter", "growth", "agency"]), interval: z.enum(["monthly", "annual"]) });

async function assertFitsPlan(workspaceId: string, planId: PlanId) {
  const plan = PLANS[planId];
  const [accounts, members] = await Promise.all([
    db.socialAccount.count({ where: { workspaceId, connectionStatus: { not: "disconnected" } } }),
    db.workspaceMember.count({ where: { workspaceId, status: "active" } }),
  ]);
  if (accounts > plan.limits.accounts) throw new UserError(`${plan.name} allows ${plan.limits.accounts} connected accounts; you have ${accounts}. Disconnect some first.`);
  if (members > plan.limits.seats) throw new UserError(`${plan.name} allows ${plan.limits.seats} seats; you have ${members} members. Remove some first.`);
}

export const startCheckout = workspaceAction("billing.manage", checkoutSchema, async ({ planId, interval }, ctx) => {
  if (!ctx.user.emailVerifiedAt) throw new UserError("Verify your email address before changing your plan.");
  await assertFitsPlan(ctx.workspace.id, planId);
  const sub = await db.subscription.findUnique({ where: { workspaceId: ctx.workspace.id } });
  const plan = PLANS[planId];

  if (razorpayConfigured()) {
    try {
      // A plan set to end can't be changed at Razorpay, and a new checkout would charge alongside it until then.
      if (sub?.provider === "razorpay" && sub.providerSubscriptionId && sub.status === "active" && sub.cancelAtPeriodEnd) {
        const end = sub.currentPeriodEnd.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: ctx.workspace.timezone });
        throw new UserError(`Your current plan is set to end on ${end}. Choose a new plan after that date.`);
      }
      if (sub?.provider === "razorpay" && sub.providerSubscriptionId && sub.status === "active") {
        await changeSubscriptionPlan(sub.providerSubscriptionId, planId, interval);
        await logAudit(ctx.workspace.id, ctx.user.id, "billing.plan_change_requested", "subscription", sub.id, { planId, interval });
        revalidatePath("/app/billing");
        return { ok: true, message: `Plan change to ${plan.name} requested. It applies once Razorpay confirms.` };
      }
      const created = await createSubscription({ plan: planId, interval, workspaceId: ctx.workspace.id, email: ctx.user.email });
      if (!created.short_url) throw new Error("Missing checkout URL");
      await logAudit(ctx.workspace.id, ctx.user.id, "billing.checkout_started", "subscription", created.id, { planId, interval });
      return { ok: true, data: { redirectUrl: created.short_url } };
    } catch (err) {
      if (err instanceof UserError) throw err;
      console.error("[billing] checkout failed", err);
      throw new UserError("We couldn't start checkout. Please try again or contact support.");
    }
  }

  if (!simulatedBillingAllowed) throw new UserError("Billing isn't configured yet. Contact support to change your plan.");

  // Local development only: simulate a successful checkout. Clearly labelled in the UI and invoice list.
  const now = new Date();
  const end = new Date(now);
  if (interval === "monthly") end.setMonth(end.getMonth() + 1);
  else end.setFullYear(end.getFullYear() + 1);
  await db.$transaction([
    db.subscription.upsert({
      where: { workspaceId: ctx.workspace.id },
      create: { workspaceId: ctx.workspace.id, provider: "simulated", planId, interval, status: "active", currentPeriodStart: now, currentPeriodEnd: end },
      update: { provider: "simulated", planId, interval, status: "active", currentPeriodStart: now, currentPeriodEnd: end, cancelAtPeriodEnd: false, graceUntil: null },
    }),
    db.workspace.update({ where: { id: ctx.workspace.id }, data: { planId } }),
    db.invoice.create({
      data: { workspaceId: ctx.workspace.id, planId, amount: (interval === "monthly" ? plan.monthly : plan.annual) * 100, currency: "INR", status: "paid", providerInvoiceId: null },
    }),
  ]);
  await logAudit(ctx.workspace.id, ctx.user.id, "billing.simulated_checkout", "subscription", null, { planId, interval });
  await notify(ctx.workspace.id, { roles: ["owner"] }, { type: "billing", title: `${plan.name} plan active (simulated)`, body: "Development checkout — no payment was taken.", link: "/app/billing" });
  revalidatePath("/app", "layout");
  return { ok: true, message: `${plan.name} plan activated (simulated — no payment taken)` };
});

export const cancelPlan = workspaceAction("billing.manage", z.object({}), async (_input, ctx) => {
  const sub = await db.subscription.findUnique({ where: { workspaceId: ctx.workspace.id } });
  if (!sub || sub.status === "canceled") throw new UserError("There's no active subscription to cancel.");
  if (sub.provider === "razorpay" && sub.providerSubscriptionId) {
    try {
      await rzpCancel(sub.providerSubscriptionId, true);
    } catch {
      throw new UserError("We couldn't reach the billing provider. Please try again.");
    }
  }
  if (sub.status === "trialing") {
    await db.subscription.update({ where: { id: sub.id }, data: { status: "canceled", cancelAtPeriodEnd: false } });
  } else {
    await db.subscription.update({ where: { id: sub.id }, data: { cancelAtPeriodEnd: true } });
  }
  await logAudit(ctx.workspace.id, ctx.user.id, "billing.cancel_requested", "subscription", sub.id);
  revalidatePath("/app", "layout");
  return { ok: true, message: sub.status === "trialing" ? "Trial ended. Your data stays available read-only." : "Your plan will end at the close of the current billing period." };
});

export const resumePlan = workspaceAction("billing.manage", z.object({}), async (_input, ctx) => {
  const sub = await db.subscription.findUnique({ where: { workspaceId: ctx.workspace.id } });
  if (!sub?.cancelAtPeriodEnd) throw new UserError("Your plan isn't scheduled to cancel.");
  if (sub.provider === "razorpay") throw new UserError("Razorpay cancellations can't be undone. Choose a plan again after the period ends.");
  await db.subscription.update({ where: { id: sub.id }, data: { cancelAtPeriodEnd: false } });
  await logAudit(ctx.workspace.id, ctx.user.id, "billing.resumed", "subscription", sub.id);
  revalidatePath("/app/billing");
  return { ok: true, message: "Your plan will renew as normal." };
});
