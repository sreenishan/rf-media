import { Sparkles } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { FEATURE_LABELS, PLANS, type Feature } from "@/lib/billing/plans";

/** Shown during a trial on features that need a higher plan than the trial plan once the trial ends. */
export function TrialFeatureNote({ feature, trialPlanId }: { feature: Feature; trialPlanId: string }) {
  const info = FEATURE_LABELS[feature];
  const plan = PLANS[info.plan];
  if (PLANS[trialPlanId as keyof typeof PLANS]?.features.includes(feature)) return null;
  return (
    <div className="mb-6 flex items-start gap-3 rounded-2xl border border-primary/20 bg-primary-soft/60 px-4 py-3 text-sm">
      <Sparkles className="mt-0.5 size-4 shrink-0 text-primary" />
      <p className="text-muted">
        <span className="font-semibold text-fg">Included in your free trial.</span> After the trial, {info.label.toLowerCase()} is part of the{" "}
        {plan.name} plan. Anything you create stays visible on every plan.
      </p>
    </div>
  );
}

/** Shown when a feature isn't included in the workspace's current plan. */
export function UpgradeCard({ feature, description }: { feature: Feature; description?: string }) {
  const info = FEATURE_LABELS[feature];
  const plan = PLANS[info.plan];
  return (
    // Phones: icon stays beside the title and the button takes its own full-width row.
    <div className="mb-6 flex flex-wrap items-start gap-x-4 gap-y-3 rounded-2xl border border-primary/20 bg-primary-soft/60 p-5 sm:flex-nowrap sm:items-center">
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
      <ButtonLink href="/app/billing" size="md" className="w-full sm:w-auto">
        View plans
      </ButtonLink>
    </div>
  );
}
