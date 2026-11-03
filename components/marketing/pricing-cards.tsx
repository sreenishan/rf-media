"use client";

import * as React from "react";
import { Check } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { Segmented } from "@/components/ui/tabs";
import { Badge } from "@/components/ui/badge";
import { PLAN_LIST } from "@/lib/billing/plans";
import { formatCurrency, cn } from "@/lib/utils";

export function PricingCards() {
  const [interval, setInterval] = React.useState<"monthly" | "annual">("monthly");
  return (
    <div>
      <div className="flex flex-col items-center gap-2">
        <Segmented
          label="Billing period"
          value={interval}
          onChange={setInterval}
          options={[
            { value: "monthly", label: "Monthly" },
            { value: "annual", label: "Annual · 2 months free" },
          ]}
        />
      </div>
      <div className="mt-10 grid gap-4 md:grid-cols-3 lg:items-center">
        {PLAN_LIST.map((plan) => {
          const featured = plan.id === "growth";
          const price = interval === "monthly" ? plan.monthly : Math.round(plan.annual / 12);
          return (
            <div
              key={plan.id}
              className={cn(
                "relative flex flex-col rounded-2xl border p-5 lg:p-6",
                featured
                  ? "border-primary/40 bg-gradient-to-b from-primary-soft/70 to-surface shadow-[0_20px_50px_-24px_rgb(79_70_229/0.45)] ring-1 ring-primary/20 lg:-my-3 lg:py-9"
                  : "border-border bg-surface shadow-[var(--shadow-card)]",
              )}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-base font-semibold">{plan.name}</h3>
                {featured && <Badge tone="primary">Recommended</Badge>}
              </div>
              <p className="mt-0.5 text-xs font-medium text-primary">{plan.tier}</p>
              <p className="mt-3 min-h-10 text-sm text-muted">{plan.description}</p>
              <div className="mt-5 flex items-baseline gap-1">
                <span className="text-[34px] leading-none font-semibold tracking-[-0.02em] tabular">{formatCurrency(price)}</span>
                <span className="text-sm text-muted">/ month</span>
              </div>
              <p className="mt-1 h-4 text-xs text-muted">
                {interval === "annual" ? `${formatCurrency(plan.annual)} billed yearly` : "Billed monthly"}
              </p>
              <ButtonLink href="/sign-up" variant={featured ? "primary" : "secondary"} className="mt-5 w-full">
                Start free trial
              </ButtonLink>
              <ul className="mt-6 space-y-2.5 text-sm text-fg-2">
                {plan.highlights.map((h) => (
                  <li key={h} className="flex gap-2.5">
                    <Check className="mt-0.5 size-4 shrink-0 text-primary" />
                    {h}
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
      <p className="mt-6 text-center text-xs text-muted">
        Introductory prices in INR. Taxes such as GST may apply. Every plan starts with a 14-day trial — no card required.
      </p>
    </div>
  );
}
