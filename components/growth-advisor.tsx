import Link from "next/link";
import { ArrowRight, Compass, TrendingDown, TrendingUp, Minus } from "lucide-react";
import type { AdvisorResult } from "@/lib/analytics/advisor";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { ConfidenceBadge } from "@/components/domain";
import { cn } from "@/lib/utils";

const TREND = {
  up: { icon: TrendingUp, cls: "bg-success-soft text-success" },
  down: { icon: TrendingDown, cls: "bg-danger-soft text-danger" },
  flat: { icon: Minus, cls: "bg-subtle text-fg-2" },
  unknown: { icon: Compass, cls: "bg-primary-soft text-primary" },
} as const;

/** Dashboard summary of what changed, why it might have changed, and what to try next. */
export function GrowthAdvisorCard({ advice, days }: { advice: AdvisorResult; days: number }) {
  const t = TREND[advice.trend];
  return (
    <Card className="mb-6">
      <CardHeader
        title="Growth Advisor"
        description={`What changed in the last ${days} days and what to try next, from your own posts.`}
        tip="Compares your posts with the previous period of the same length. These are observations from your data, not proof of cause or a guarantee of results."
      />
      <CardBody>
        <div className="flex items-start gap-3">
          <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", t.cls)} aria-hidden>
            <t.icon className="size-4" />
          </span>
          <div className="min-w-0 pt-0.5">
            <p className="text-sm font-medium text-fg">{advice.headline}</p>
            {advice.suggestion && <p className="mt-1 text-sm text-fg-2">{advice.suggestion}</p>}
          </div>
        </div>

        {advice.insights.length > 0 && (
          <ul className="mt-4 grid gap-3 md:grid-cols-2">
            {advice.insights.map((i) => (
              <li key={i.kind}>
                <Link href={i.href} className="group flex h-full flex-col rounded-2xl border border-border p-3 transition-colors hover:border-border-strong hover:bg-subtle">
                  <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-medium text-fg">{i.title}</p>
                    <ConfidenceBadge level={i.confidence} />
                  </div>
                  <p className="text-xs text-muted">{i.evidence}</p>
                  <p className="mt-2 flex items-start gap-1 text-xs font-medium text-primary">
                    <ArrowRight className="mt-0.5 size-3 shrink-0 transition-transform group-hover:translate-x-0.5" />
                    {i.nextStep}
                  </p>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
