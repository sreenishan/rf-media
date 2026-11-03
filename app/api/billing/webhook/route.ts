import { NextResponse, type NextRequest } from "next/server";
import { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { sha256 } from "@/lib/crypto";
import { verifyWebhookSignature } from "@/lib/billing/razorpay";
import { applyRazorpayEvent, type RazorpayWebhook } from "@/lib/billing/webhook";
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
    const outcome = applyRazorpayEvent(evt);
    if (!outcome.patch) return NextResponse.json({ ok: true, ignored: true });

    const sub = outcome.providerSubscriptionId
      ? await db.subscription.findUnique({ where: { providerSubscriptionId: outcome.providerSubscriptionId } })
      : null;
    const workspaceId = sub?.workspaceId ?? outcome.workspaceId;
    if (!workspaceId || !(await db.workspace.findUnique({ where: { id: workspaceId }, select: { id: true } }))) {
      console.warn("[billing] webhook for unknown workspace", evt.event);
      return NextResponse.json({ ok: true, ignored: true });
    }

    const planId = outcome.patch.planId ?? sub?.planId ?? "starter";
    await db.$transaction(async (tx) => {
      await tx.subscription.upsert({
        where: { workspaceId },
        create: {
          workspaceId,
          provider: "razorpay",
          providerSubscriptionId: outcome.providerSubscriptionId,
          planId,
          status: outcome.patch!.status ?? "active",
          currentPeriodStart: outcome.patch!.currentPeriodStart ?? new Date(),
          currentPeriodEnd: outcome.patch!.currentPeriodEnd ?? new Date(Date.now() + 30 * 86400_000),
          graceUntil: outcome.patch!.graceUntil ?? null,
        },
        update: { ...outcome.patch, provider: "razorpay", providerSubscriptionId: outcome.providerSubscriptionId ?? undefined },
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
