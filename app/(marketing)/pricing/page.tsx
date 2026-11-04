import { Check, Minus } from "lucide-react";
import { PricingCards } from "@/components/marketing/pricing-cards";
import { CtaBand, FaqList, PageHero, Section, SectionHeading } from "@/components/marketing/section";
import { BILLING_FAQ } from "@/components/marketing/content";
import { FEATURE_LABELS, PLAN_LIST, type Feature } from "@/lib/billing/plans";
import { formatNumber } from "@/lib/utils";

export const metadata = { title: "Pricing" };

const limitRows: { label: string; key: keyof (typeof PLAN_LIST)[number]["limits"]; suffix?: string }[] = [
  { label: "Connected social accounts", key: "accounts" },
  { label: "Team seats", key: "seats" },
  { label: "Scheduled posts / month", key: "scheduledPostsPerMonth" },
  { label: "AI generations / month", key: "aiGenerationsPerMonth" },
  { label: "Analytics history", key: "analyticsHistoryDays", suffix: " days" },
  { label: "Tracked competitors", key: "competitors" },
];

const baseRows = ["Brand profile & AI context", "AI content studio", "Content calendar & drafts", "Scheduling where supported", "Basic analytics", "Media library"];

export default function PricingPage() {
  return (
    <>
      <PageHero eyebrow="Pricing" title="Plans for every stage" description="Try every feature free for 14 days, including campaigns and leads. No card required. Change plans whenever you need to." />
      <Section className="pt-12 sm:pt-16">
        <PricingCards />
      </Section>

      <div className="border-y border-border bg-surface">
        <Section className="py-14 sm:py-20">
          <SectionHeading size="sm" title="Compare plans" />
          {/* Fixed layout so all three plans fit side by side on phones; overflow-x-auto stays as a safety net. */}
          <div className="mt-10 overflow-x-auto rounded-xl border border-border scrollbar-thin">
            <table className="w-full table-fixed text-[13px] sm:text-sm">
              <caption className="sr-only">Plan comparison</caption>
              <colgroup>
                <col className="w-[34%]" />
                <col />
                <col />
                <col />
              </colgroup>
              <thead>
                <tr className="bg-subtle">
                  <th scope="col" className="px-2.5 py-3 text-left font-medium text-muted sm:px-5">
                    <span className="sr-only">Feature</span>
                  </th>
                  {PLAN_LIST.map((p) => (
                    <th key={p.id} scope="col" className="px-2.5 py-3 text-left font-semibold text-fg sm:px-5">
                      {p.name}
                      <span className="hidden text-xs font-normal text-muted sm:block">{p.tier}</span>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                <tr>
                  <td colSpan={4} className="border-t border-border bg-bg px-2.5 py-2 text-xs font-medium tracking-wide text-muted uppercase sm:px-5">
                    Limits
                  </td>
                </tr>
                {limitRows.map((row) => (
                  <tr key={row.key} className="border-t border-border">
                    <th scope="row" className="px-2.5 py-3 text-left font-normal text-fg-2 sm:px-5">
                      {row.label}
                    </th>
                    {PLAN_LIST.map((p) => (
                      <td key={p.id} className="px-2.5 py-3 text-fg tabular sm:px-5">
                        {p.limits[row.key] === 0 ? <Minus className="size-4 text-muted" aria-label="Not included" /> : `${formatNumber(p.limits[row.key])}${row.suffix ?? ""}`}
                      </td>
                    ))}
                  </tr>
                ))}
                <tr>
                  <td colSpan={4} className="border-t border-border bg-bg px-2.5 py-2 text-xs font-medium tracking-wide text-muted uppercase sm:px-5">
                    Features
                  </td>
                </tr>
                {baseRows.map((label) => (
                  <tr key={label} className="border-t border-border">
                    <th scope="row" className="px-2.5 py-3 text-left font-normal text-fg-2 sm:px-5">
                      {label}
                    </th>
                    {PLAN_LIST.map((p) => (
                      <td key={p.id} className="px-2.5 py-3 sm:px-5">
                        <Check className="size-4 text-primary" aria-label="Included" />
                      </td>
                    ))}
                  </tr>
                ))}
                {(Object.keys(FEATURE_LABELS) as Feature[]).map((f) => (
                  <tr key={f} className="border-t border-border">
                    <th scope="row" className="px-2.5 py-3 text-left font-normal text-fg-2 sm:px-5">
                      {FEATURE_LABELS[f].label}
                    </th>
                    {PLAN_LIST.map((p) => (
                      <td key={p.id} className="px-2.5 py-3 sm:px-5">
                        {p.features.includes(f) ? (
                          <Check className="size-4 text-primary" aria-label="Included" />
                        ) : (
                          <Minus className="size-4 text-muted" aria-label="Not included" />
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-4 text-xs text-muted">
            Feature availability on each social platform depends on that platform's official API and approval status. Introductory prices in INR, exclusive of taxes.
          </p>
        </Section>
      </div>

      <Section>
        <div className="grid gap-10 lg:grid-cols-[1fr_1.6fr]">
          <SectionHeading align="left" eyebrow="Billing FAQ" title="About plans and payments" />
          <FaqList items={BILLING_FAQ} />
        </div>
      </Section>
      <CtaBand />
    </>
  );
}
