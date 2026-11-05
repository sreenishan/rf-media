import type { LeadScore } from "@/lib/lead-score";
import { Tooltip } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

const BAND = {
  hot: { label: "Hot", cls: "bg-success-soft text-success ring-success/15" },
  warm: { label: "Warm", cls: "bg-warning-soft text-warning ring-warning/20" },
  cold: { label: "Cold", cls: "bg-subtle text-fg-2 ring-border" },
} as const;

/** The part with the most points left to gain: the most useful next step for this lead. */
export function biggestGap(s: LeadScore) {
  return [...s.parts].sort((a, b) => b.max - b.points - (a.max - a.points))[0];
}

/** Score pill; hover or focus shows every part of the score with its reason. */
export function LeadScoreBadge({ score }: { score: LeadScore | null }) {
  if (!score) return <span className="text-faint" aria-label="Not scored (closed lead)">—</span>;
  const b = BAND[score.band];
  return (
    <Tooltip
      content={
        <div className="max-w-xs space-y-1.5 py-0.5 text-left">
          <p className="font-medium">
            Lead score {score.score}/100 · {b.label}
          </p>
          {score.parts.map((p) => (
            <p key={p.label} className="text-xs leading-snug">
              <span className="font-medium tabular">
                {p.label} {p.points}/{p.max}
              </span>{" "}
              · {p.reason}
            </p>
          ))}
          <p className="text-xs opacity-80">A guide for who to follow up first, not a chance of closing.</p>
        </div>
      }
    >
      <button
        type="button"
        className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset tabular", b.cls)}
        aria-label={`Lead score ${score.score} out of 100, ${b.label}. ${score.parts.map((p) => `${p.label} ${p.points} of ${p.max}: ${p.reason}`).join(" ")}`}
      >
        {score.score} <span className="font-normal">{b.label}</span>
      </button>
    </Tooltip>
  );
}
