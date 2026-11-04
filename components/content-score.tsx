"use client";

import * as React from "react";
import { ChevronDown } from "lucide-react";
import type { ContentScore } from "@/lib/ai/score";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/misc";
import { cn } from "@/lib/utils";

const GRADE = {
  strong: { label: "Strong", tone: "success" },
  good: { label: "Good", tone: "info" },
  needs_work: { label: "Needs work", tone: "warning" },
} as const;

/** Live 0–100 checklist score for the draft in the studio, with the reason for every point. */
export function ContentScoreCard({ score }: { score: ContentScore }) {
  const [open, setOpen] = React.useState(false);
  const g = GRADE[score.grade];
  // Show the parts with the most room to improve first.
  const parts = [...score.parts].sort((a, b) => a.points / a.max - b.points / b.max);
  const toImprove = parts.filter((p) => p.points < p.max);
  return (
    <Card>
      <CardHeader
        title="Content score"
        tip="A checklist of good practice plus this account's own past results. It's a guide to strengthen the post, not a prediction of likes or reach."
        action={<Badge tone={g.tone}>{g.label}</Badge>}
      />
      <CardBody>
        <div className="flex items-baseline gap-1.5">
          <span className="text-3xl font-semibold tracking-tight text-fg tabular">{score.total}</span>
          <span className="text-sm text-muted">/ 100</span>
        </div>
        <Progress
          value={score.total}
          tone={score.grade === "strong" ? "success" : score.grade === "good" ? "primary" : "warning"}
          label="Content score"
          valueText={`${score.total} out of 100`}
          className="mt-2"
        />
        {toImprove[0] && <p className="mt-3 text-[13px] text-fg-2">{toImprove[0].reason}</p>}
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="mt-3 inline-flex items-center gap-1 rounded-sm text-xs font-medium text-primary hover:underline"
        >
          {open ? "Hide breakdown" : "See breakdown"}
          <ChevronDown className={cn("size-3.5 transition-transform", open && "rotate-180")} />
        </button>
        {open && (
          <ul className="mt-3 space-y-2.5">
            {parts.map((p) => (
              <li key={p.key} className="text-[13px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-fg">{p.label}</span>
                  <span className={cn("tabular", p.points === p.max ? "text-success" : p.points === 0 ? "text-danger" : "text-fg-2")}>
                    {p.points}/{p.max}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-muted">{p.reason}</p>
              </li>
            ))}
          </ul>
        )}
      </CardBody>
    </Card>
  );
}
