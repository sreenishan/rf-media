import { NextResponse, type NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { sha256 } from "@/lib/crypto";
import { endSubscriptionNow, planFromRazorpayPlanId, verifyWebhookSignature } from "@/lib/billing/razorpay";
import { applyRazorpayEvent, LIVE_EVENTS, type RazorpayWebhook } from "@/lib/billing/webhook";
import { logAudit, notify } from "@/lib/activity";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const secret = env.RAZORPAY_WEBHOOK_SECRET;
  if (!secret) return NextResponse.json({ error: "Webhook not configured" }, { status: 503 });

  const raw = await req.text();
  if (!verifyWebhookSignature(raw, req.headers.get("x-razorpay-signature"), secret)) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 401 });
  }

  let evt: RazorpayWebhook;
  try {
    evt = JSON.parse(raw);
  } catch {
    return NextResponse.json({ error: "Invalid JSON" }, { status: 400 });
  }

  const eventId = req.headers.get("x-razorpay-event-id") ?? sha256(raw);
  // Idempotency: record the event first; a duplicate delivery hits the unique constraint.
  try {
    await db.billingEvent.create({ data: { provider: "razorpay", eventId, type: evt.event } });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === "P2002") {
      return NextResponse.json({ ok: true, duplicate: true });
    }
    throw err;
  }

  try {
    const outcome = applyRazorpayEvent(evt, new Date(), planFromRazorpayPlanId);
    if (!outcome.patch) return NextResponse.json({ ok: true, ignored: true });
    const eventSubId = outcome.providerSubscriptionId;
    const live = LIVE_EVENTS.has(evt.event);

    let sub = eventSubId ? await db.subscription.findUnique({ where: { providerSubscriptionId: eventSubId } }) : null;
    const workspaceId = sub?.workspaceId ?? outcome.workspaceId;
    if (!workspaceId || !(await db.workspace.findUnique({ where: { id: workspaceId }, select: { id: true } }))) {
      // Nobody can use a deleted workspace's plan: a live subscription for one is ended so it never charges
      // again (say, a checkout paid after its workspace was deleted).
      if (live && eventSubId) await endQuietly(eventSubId, "its workspace no longer exists");
      console.warn("[billing] webhook for unknown workspace", evt.event);
      return NextResponse.json({ ok: true, ignored: true });
    }

    // Each workspace has one current subscription. An event from another one (an abandoned or older
    // checkout) never changes it, except a newer subscription going live, which replaces one that isn't active.
    sub ??= await db.subscription.findUnique({ where: { workspaceId } });
    let replaced: string | null = null;
    if (sub && eventSubId && sub.providerSubscriptionId !== eventSubId) {
      const currentIsRazorpay = sub.provider === "razorpay" && !!sub.providerSubscriptionId && sub.status !== "canceled";
      if (!live) {
        console.warn("[billing] ignored an event from a subscription that isn't the workspace's current one", evt.event);
        return NextResponse.json({ ok: true, ignored: true });
      }
      if (currentIsRazorpay && sub.status === "active") {
        // Two checkouts were both paid. The workspace keeps the one it has; the other is ended so it doesn't
        // charge again, and the owner is told, as its first payment may need refunding.
        await endQuietly(eventSubId, "the workspace already has an active subscription");
        await notify(workspaceId, { roles: ["owner"] }, {
          type: "billing",
          title: "A second subscription was cancelled",
          body: "A second checkout went through while your plan was already active, so the second subscription was cancelled. If you were charged twice, contact support for a refund.",
          link: "/app/billing",
        });
        return NextResponse.json({ ok: true, ignored: true });
      }
      if (currentIsRazorpay) replaced = sub.providerSubscriptionId;
    }

    const planId = outcome.patch.planId ?? sub?.planId ?? "starter";
    await db.$transaction(async (tx) => {
      await tx.subscription.upsert({
        where: { workspaceId },
        create: {
          workspaceId,
          provider: "razorpay",
          providerSubscriptionId: eventSubId,
          planId,
          interval: outcome.patch!.interval ?? "monthly",
          status: outcome.patch!.status ?? "active",
          currentPeriodStart: outcome.patch!.currentPeriodStart ?? new Date(),
          currentPeriodEnd: outcome.patch!.currentPeriodEnd ?? new Date(Date.now() + 30 * 86400_000),
          graceUntil: outcome.patch!.graceUntil ?? null,
        },
        update: { ...outcome.patch, provider: "razorpay", providerSubscriptionId: eventSubId ?? undefined, ...(replaced && { cancelAtPeriodEnd: false }) },
      });
      await tx.workspace.update({ where: { id: workspaceId }, data: { planId } });
      if (outcome.invoice) {
        const { providerInvoiceId, ...inv } = outcome.invoice;
        if (providerInvoiceId) {
          await tx.invoice.upsert({
            where: { providerInvoiceId },
            create: { workspaceId, planId, providerInvoiceId, ...inv },
            update: { status: inv.status },
          });
        } else {
          await tx.invoice.create({ data: { workspaceId, planId, ...inv } });
        }
      }
    });
    // The subscription this one replaced (one whose payments had failed) is ended, so the two never both charge.
    if (replaced) await endQuietly(replaced, "a newer subscription replaced it");

    await logAudit(workspaceId, null, `billing.${evt.event}`, "subscription", outcome.providerSubscriptionId);
    if (outcome.notification) {
      await notify(workspaceId, { roles: ["owner"] }, { type: "billing", ...outcome.notification, link: "/app/billing" });
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    // Allow Razorpay to retry: remove the idempotency record so the redelivery is processed.
    await db.billingEvent.deleteMany({ where: { provider: "razorpay", eventId } });
    console.error("[billing] webhook processing failed", err);
    return NextResponse.json({ error: "Processing failed" }, { status: 500 });
  }
}

/**
 * Ends a Razorpay subscription that must not charge again. A failure is logged as an error (reported to
 * error tracking when it's on) for someone to end it in the Razorpay dashboard; the webhook still succeeds.
 */
async function endQuietly(subscriptionId: string, why: string) {
  try {
    await endSubscriptionNow(subscriptionId);
    console.warn(`[billing] ended subscription ${subscriptionId}: ${why}`);
  } catch (err) {
    console.error(`[billing] couldn't end subscription ${subscriptionId} (${why}); end it in the Razorpay dashboard`, err instanceof Error ? err.message : err);
  }
}
