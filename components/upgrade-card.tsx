import { Sparkles } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { FEATURE_LABELS, PLANS, type Feature } from "@/lib/billing/plans";

/** Shown when a feature isn't included in the workspace's current plan. */
export function UpgradeCard({ feature, description }: { feature: Feature; description?: string }) {
  const info = FEATURE_LABELS[feature];
  const plan = PLANS[info.plan];
  return (
    <div className="mb-6 flex flex-col gap-4 rounded-xl border border-primary/20 bg-primary-soft/60 p-5 sm:flex-row sm:items-center">
      <div className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-surface text-primary shadow-[var(--shadow-card)]">
        <Sparkles className="size-5" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-sm font-semibold text-fg">
          {info.label} is part of the {plan.name} plan
        </p>
        <p className="mt-0.5 text-sm text-muted">
          {description ?? `Upgrade to ${plan.name} (${plan.tier}) to use this feature. Anything you've already created stays visible.`}
        </p>
      </div>
      <ButtonLink href="/app/billing" size="md">
        View plans
      </ButtonLink>
    </div>
  );
}
