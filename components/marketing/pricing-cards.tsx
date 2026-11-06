"use client";

import * as React from "react";
import { ArrowRight, Check, Sparkles } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { PLAN_LIST } from "@/lib/billing/plans";
import { formatCurrency, cn } from "@/lib/utils";

/** Plan cards with a monthly / annual switch. Prices come from lib/billing/plans (the same ones billing uses). */
export function PricingCards() {
  const [interval, setInterval] = React.useState<"monthly" | "annual">("monthly");
  const options = [
    { value: "monthly" as const, label: "Monthly" },
    { value: "annual" as const, label: "Annual", note: "2 months free" },
  ];
  const index = interval === "monthly" ? 0 : 1;
  return (
    <div>
      <div className="flex justify-center">
        <div role="radiogroup" aria-label="Billing period" className="relative grid grid-cols-2 rounded-full border border-[var(--mk-line)] bg-[var(--mk-glass)] p-1 backdrop-blur">
          <span
            aria-hidden
            className="absolute inset-y-1 left-1 w-[calc((100%-0.5rem)/2)] rounded-full bg-brand-gradient shadow-[0_8px_24px_-8px_rgb(99_102_241/0.7)] transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
            style={{ transform: `translateX(${index * 100}%)` }}
          />
          {options.map((o) => (
            <button
              key={o.value}
              type="button"
              role="radio"
              aria-checked={interval === o.value}
              onClick={() => setInterval(o.value)}
              className={cn(
                "relative flex items-center justify-center gap-1.5 rounded-full px-4 py-2 text-[13px] font-semibold whitespace-nowrap transition-colors sm:px-6",
                interval === o.value ? "text-white" : "text-muted hover:text-fg",
              )}
            >
              {o.label}
              {o.note && (
                <span className={cn("rounded-full px-1.5 py-0.5 text-[10px] font-semibold", interval === o.value ? "bg-white/20 text-white" : "bg-success/12 text-success")}>{o.note}</span>
              )}
            </button>
          ))}
        </div>
      </div>

      <div className="mt-12 grid gap-5 md:grid-cols-3 md:items-stretch">
        {PLAN_LIST.map((plan, i) => {
          const featured = plan.id === "growth";
          const price = interval === "monthly" ? plan.monthly : Math.round(plan.annual / 12);
          const card = (
            <div className={cn("mk-spot flex h-full flex-col rounded-[23px] p-6 sm:p-7", featured ? "bg-surface" : "mk-card mk-lift rounded-3xl")}>
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-lg font-semibold tracking-tight text-fg">{plan.name}</h3>
                {featured && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-brand-gradient px-2.5 py-0.5 text-[11px] font-semibold text-white">
                    <Sparkles className="size-3" /> Recommended
                  </span>
                )}
              </div>
              <p className="mt-1 text-[12.5px] font-semibold text-[var(--mk-accent)]">{plan.tier}</p>
              <p className="mt-3 min-h-10 text-sm leading-relaxed text-muted">{plan.description}</p>
              <div className="mt-6 flex items-baseline gap-1.5">
                <span key={`${plan.id}-${interval}`} className="mk-panel-in text-[42px] leading-none font-semibold tracking-[-0.04em] text-fg tabular">
                  {formatCurrency(price)}
                </span>
                <span className="text-sm text-muted">/ month</span>
              </div>
              <p className="mt-2 h-4 text-xs text-muted">{interval === "annual" ? `${formatCurrency(plan.annual)} billed yearly` : "Billed monthly"}</p>
              <ButtonLink
                href="/sign-up"
                variant={featured ? "primary" : "secondary"}
                className={cn("mt-6 h-11 w-full rounded-full", featured && "mk-shine mk-shine-idle shadow-[0_12px_30px_-12px_rgb(99_102_241/0.8)]")}
              >
                Start free trial <ArrowRight className="mk-arrow" />
              </ButtonLink>
              <div className="my-6 mk-hairline" />
              <ul className="space-y-3 text-sm text-fg-2">
                {plan.highlights.map((h) => (
                  <li key={h} className="flex gap-2.5">
                    <span className={cn("mt-0.5 flex size-4 shrink-0 items-center justify-center rounded-full", featured ? "bg-brand-gradient text-white" : "bg-[var(--mk-line)] text-[var(--mk-accent)]")}>
                      <Check className="size-2.5" />
                    </span>
                    {h}
                  </li>
                ))}
              </ul>
            </div>
          );
          return (
            <div key={plan.id} data-reveal style={{ "--d": `${i * 110}ms` } as React.CSSProperties} className={cn(featured && "md:-my-3")}>
              {featured ? (
                <div className="mk-glow-border h-full rounded-3xl bg-[var(--mk-line-strong)] shadow-[0_30px_80px_-30px_rgb(99_102_241/0.6)]" style={{ "--r": "24px" } as React.CSSProperties}>
                  {card}
                </div>
              ) : (
                card
              )}
            </div>
          );
        })}
      </div>
      <p className="mt-8 text-center text-xs text-muted" data-reveal>
        Introductory prices in INR. Taxes such as GST may apply. Every plan starts with a 14-day trial, no card required.
      </p>
    </div>
  );
}
