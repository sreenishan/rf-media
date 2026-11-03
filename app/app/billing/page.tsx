import { AlertTriangle, FlaskConical, Receipt } from "lucide-react";
import { db } from "@/lib/db";
import { demoAllowed } from "@/lib/env";
import { requireWorkspace } from "@/lib/workspace";
import { getEntitlements, usageThisMonth, aiLimit } from "@/lib/billing/entitlements";
import { razorpayConfigured } from "@/lib/billing/razorpay";
import { PLAN_LIST } from "@/lib/billing/plans";
import { formatCurrency, formatDate } from "@/lib/utils";
import { PageHeader, Progress, EmptyState, Table, Th, Td } from "@/components/ui/misc";
import { Card, CardHeader, CardBody } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PlanPicker, CancelResume } from "./client";

export const metadata = { title: "Billing & usage" };

const STATUS: Record<string, { label: string; tone: "success" | "warning" | "danger" | "neutral" | "info" }> = {
  trialing: { label: "Trial", tone: "info" },
  active: { label: "Active", tone: "success" },
  past_due: { label: "Payment overdue", tone: "warning" },
  canceled: { label: "Cancelled", tone: "neutral" },
  none: { label: "No plan", tone: "danger" },
};

export default async function BillingPage() {
  const ctx = await requireWorkspace("view");
  const wsId = ctx.workspace.id;
  const [ent, sub, aiUsed, postsUsed, accounts, seats, invoices] = await Promise.all([
    getEntitlements(wsId),
    db.subscription.findUnique({ where: { workspaceId: wsId } }),
    usageThisMonth(wsId, "ai_generation"),
    usageThisMonth(wsId, "post_scheduled"),
    db.socialAccount.count({ where: { workspaceId: wsId, connectionStatus: { not: "disconnected" } } }),
    db.workspaceMember.count({ where: { workspaceId: wsId, status: "active" } }),
    db.invoice.findMany({ where: { workspaceId: wsId }, orderBy: { issuedAt: "desc" }, take: 24 }),
  ]);
  const canManage = ctx.can("billing.manage");
  const mode = razorpayConfigured() ? "razorpay" : demoAllowed ? "simulated" : "unconfigured";
  const status = STATUS[ent.status] ?? STATUS.none!;
  const limits = ent.plan.limits;
  const meters = [
    { label: "AI generations", used: aiUsed, limit: aiLimit(ent.plan), hint: "Resets on the 1st of each month" },
    { label: "Scheduled posts", used: postsUsed, limit: limits.scheduledPostsPerMonth, hint: "This month" },
    { label: "Connected accounts", used: accounts, limit: limits.accounts, hint: "Across all platforms" },
    { label: "Team seats", used: seats, limit: limits.seats, hint: "Active members" },
  ];

  return (
    <>
      <PageHeader title="Billing & usage" description="Your plan, what you've used this month, and receipts." />

      {ent.status === "past_due" && (
        <div className="mb-5 flex items-start gap-3 rounded-lg border border-warning/25 bg-warning-soft px-4 py-3 text-sm text-warning">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <p>
            <span className="font-medium">Your last payment failed.</span>{" "}
            {ent.inGrace ? `You have until ${formatDate(sub?.graceUntil)} to update your payment method before publishing pauses.` : "Creating and publishing are paused until billing is updated."}
          </p>
        </div>
      )}
      {mode === "simulated" && (
        <div className="mb-5 flex items-start gap-3 rounded-lg border border-warning/25 bg-warning-soft px-4 py-3 text-sm text-warning">
          <FlaskConical className="mt-0.5 size-4 shrink-0" />
          <p>
            <span className="font-medium">Development billing.</span> No payment provider is configured, so plan changes are simulated and no money is charged.
          </p>
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <Card className="lg:col-span-1">
          <CardHeader title="Current plan" />
          <CardBody className="space-y-4">
            <div>
              <div className="flex items-center gap-2">
                <p className="text-2xl font-semibold tracking-tight">{ent.plan.name}</p>
                <Badge tone={status.tone}>{status.label}</Badge>
              </div>
              <p className="mt-1 text-sm text-muted">{ent.plan.tier}</p>
            </div>
            <dl className="space-y-2 text-sm">
              {ent.trialDaysLeft !== null && (
                <div className="flex justify-between">
                  <dt className="text-muted">Trial ends</dt>
                  <dd>
                    {formatDate(ent.periodEnd)} ({ent.trialDaysLeft} days)
                  </dd>
                </div>
              )}
              {ent.status === "active" && (
                <div className="flex justify-between">
                  <dt className="text-muted">{ent.cancelAtPeriodEnd ? "Ends on" : "Renews on"}</dt>
                  <dd>{formatDate(ent.periodEnd)}</dd>
                </div>
              )}
              {sub && ent.status !== "trialing" && (
                <div className="flex justify-between">
                  <dt className="text-muted">Billing</dt>
                  <dd className="capitalize">
                    {sub.interval} · {sub.provider === "simulated" ? "simulated" : sub.provider}
                  </dd>
                </div>
              )}
            </dl>
            {ent.cancelAtPeriodEnd && <p className="rounded-lg bg-subtle px-3 py-2 text-xs text-muted">Your plan is set to cancel at the end of the period. Data stays available read-only afterwards.</p>}
            {ent.readOnly && <p className="rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">Your plan is inactive. You can view everything, but creating and scheduling are paused.</p>}
            {canManage && sub && sub.status !== "canceled" && <CancelResume cancelAtPeriodEnd={ent.cancelAtPeriodEnd} trialing={ent.status === "trialing"} />}
          </CardBody>
        </Card>

        <Card className="lg:col-span-2">
          <CardHeader title="Usage this month" description="Limits come from your plan. You'll get a notification before you run out." />
          <CardBody className="grid gap-5 sm:grid-cols-2">
            {meters.map((m) => {
              const pct = m.limit > 0 ? (m.used / m.limit) * 100 : 0;
              return (
                <div key={m.label}>
                  <div className="flex items-baseline justify-between text-sm">
                    <span className="font-medium text-fg">{m.label}</span>
                    <span className="tabular text-muted">
                      {m.used} / {m.limit}
                    </span>
                  </div>
                  <Progress value={pct} className="mt-2" tone={pct >= 100 ? "danger" : pct >= 80 ? "warning" : "primary"} />
                  <p className="mt-1.5 text-xs text-muted">{m.hint}</p>
                </div>
              );
            })}
          </CardBody>
        </Card>
      </div>

      <section className="mt-8">
        <h2 className="mb-1 text-[15px] font-semibold">Plans</h2>
        <p className="mb-4 text-sm text-muted">Prices in INR, excluding applicable taxes. Prices are introductory and may change with notice.</p>
        <PlanPicker
          plans={PLAN_LIST}
          currentPlanId={ent.status === "trialing" || ent.status === "none" ? null : ent.plan.id}
          currentInterval={(sub?.interval as "monthly" | "annual") ?? "monthly"}
          canManage={canManage}
          mode={mode}
          verified={!!ctx.user.emailVerifiedAt}
        />
      </section>

      <Card className="mt-8">
        <CardHeader title="Invoices & receipts" />
        {invoices.length === 0 ? (
          <EmptyState icon={Receipt} title="No invoices yet" description="Receipts appear here after your first payment." className="py-10" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Date</Th>
                <Th>Plan</Th>
                <Th>Status</Th>
                <Th className="text-right">Amount</Th>
                <Th>Reference</Th>
              </tr>
            </thead>
            <tbody>
              {invoices.map((inv) => (
                <tr key={inv.id}>
                  <Td>{formatDate(inv.issuedAt)}</Td>
                  <Td className="capitalize">{inv.planId}</Td>
                  <Td>
                    <Badge tone={inv.status === "paid" ? "success" : inv.status === "failed" ? "danger" : "neutral"}>{inv.status[0]!.toUpperCase() + inv.status.slice(1)}</Badge>
                  </Td>
                  <Td className="text-right tabular">{formatCurrency(inv.amount / 100, inv.currency)}</Td>
                  <Td className="text-xs text-muted">{inv.providerInvoiceId ?? "Simulated (no payment)"}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
