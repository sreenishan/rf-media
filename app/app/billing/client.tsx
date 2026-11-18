"use client";

import * as React from "react";
import { Check } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ConfirmDialog } from "@/components/ui/dialog";
import { Segmented } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { useAction } from "@/components/use-action";
import { cn, formatCurrency } from "@/lib/utils";
import type { Plan } from "@/lib/billing/plans";
import { startCheckout, cancelPlan, resumePlan } from "./actions";

const ORDER = { starter: 0, growth: 1, agency: 2 } as const;

export function PlanPicker({
  plans,
  currentPlanId,
  trialPlanId = null,
  currentInterval,
  canManage,
  mode,
  verified,
}: {
  plans: Plan[];
  currentPlanId: Plan["id"] | null;
  /** The plan being trialled, if any; it's marked "Your trial" and offers Subscribe. */
  trialPlanId?: Plan["id"] | null;
  currentInterval: "monthly" | "annual";
  canManage: boolean;
  mode: "razorpay" | "simulated" | "unconfigured";
  verified: boolean;
}) {
  const [interval, setInterval] = React.useState<"monthly" | "annual">(currentInterval);
  const [pendingPlan, setPendingPlan] = React.useState<string | null>(null);
  const { run } = useAction(startCheckout, {
    onSuccess: (r) => {
      const url = (r.data as { redirectUrl?: string } | undefined)?.redirectUrl;
      if (url) window.location.href = url;
    },
  });
  const choose = async (planId: Plan["id"]) => {
    setPendingPlan(planId);
    await run({ planId, interval });
    setPendingPlan(null);
  };

  return (
    <div>
      <Segmented
        label="Billing period"
        value={interval}
        onChange={setInterval}
        options={[
          { value: "monthly", label: "Monthly" },
          { value: "annual", label: "Annual · 2 months free" },
        ]}
        className="mb-4"
      />
      <div className="grid gap-4 md:grid-cols-3">
        {plans.map((p) => {
          const isCurrent = p.id === currentPlanId && interval === currentInterval;
          const isTrial = p.id === trialPlanId;
          const price = interval === "monthly" ? p.monthly : p.annual;
          const direction = currentPlanId ? (ORDER[p.id] > ORDER[currentPlanId] ? "Upgrade" : ORDER[p.id] < ORDER[currentPlanId] ? "Downgrade" : "Switch billing") : isTrial ? "Subscribe" : "Choose";
          return (
            <div
              key={p.id}
              className={cn(
                "flex flex-col rounded-2xl border bg-surface p-5 shadow-[var(--shadow-card)]",
                p.id === "growth" ? "border-primary/40 ring-1 ring-primary/20" : "border-border",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold">{p.name}</p>
                {isCurrent ? <Badge tone="success">Current</Badge> : isTrial ? <Badge tone="info">Your trial</Badge> : p.id === "growth" ? <Badge tone="primary">Recommended</Badge> : null}
              </div>
              <p className="mt-0.5 text-xs text-muted">{p.tier}</p>
              <p className="mt-4">
                <span className="text-2xl font-semibold tabular">{formatCurrency(price)}</span>
                <span className="text-sm text-muted"> / {interval === "monthly" ? "month" : "year"}</span>
              </p>
              <p className="mt-2 text-[13px] text-muted">{p.description}</p>
              <ul className="mt-4 flex-1 space-y-2">
                {p.highlights.map((h) => (
                  <li key={h} className="flex gap-2 text-[13px] text-fg-2">
                    <Check className="mt-0.5 size-3.5 shrink-0 text-primary" />
                    {h}
                  </li>
                ))}
              </ul>
              {canManage ? (
                <Button
                  className="mt-5 w-full"
                  variant={isCurrent ? "secondary" : p.id === "growth" ? "primary" : "secondary"}
                  disabled={isCurrent || mode === "unconfigured" || !verified || (pendingPlan !== null && pendingPlan !== p.id)}
                  loading={pendingPlan === p.id}
                  onClick={() => choose(p.id)}
                >
                  {isCurrent ? "Current plan" : mode === "simulated" ? `${direction} (simulated)` : direction}
                </Button>
              ) : (
                <p className="mt-5 text-center text-xs text-muted">Only the workspace owner can change plans.</p>
              )}
            </div>
          );
        })}
      </div>
      {canManage && !verified && <p className="mt-3 text-xs text-warning">Verify your email address to change plans.</p>}
      {mode === "unconfigured" && <p className="mt-3 text-xs text-muted">Billing isn't configured yet. Contact support to change your plan.</p>}
      {mode === "razorpay" && <p className="mt-3 text-xs text-muted">You'll complete payment on Razorpay's secure page. We never see your card details.</p>}
    </div>
  );
}

export function CancelResume({ cancelAtPeriodEnd, trialing }: { cancelAtPeriodEnd: boolean; trialing: boolean }) {
  const cancel = useAction(cancelPlan);
  const resume = useAction(resumePlan);
  if (cancelAtPeriodEnd) {
    return (
      <Button variant="secondary" className="w-full" loading={resume.pending} onClick={() => resume.run({})}>
        Keep my plan
      </Button>
    );
  }
  return (
    <ConfirmDialog
      trigger={
        <Button variant="danger-ghost" size="sm" className="-ml-3">
          {trialing ? "End trial early" : "Cancel plan"}
        </Button>
      }
      title={trialing ? "End your trial now?" : "Cancel your plan?"}
      description={
        trialing
          ? "Creating and scheduling will pause immediately. Your data stays available read-only and you can pick a plan any time."
          : "You'll keep access until the end of the current billing period. After that, your workspace becomes read-only. Scheduled posts after that date won't publish."
      }
      confirmLabel={trialing ? "End trial" : "Cancel plan"}
      onConfirm={() => cancel.run({})}
    />
  );
}
