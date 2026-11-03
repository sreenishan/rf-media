import { CalendarDays, Flag } from "lucide-react";

/**
 * Small decorative mini-UIs for the landing feature cards. Purely illustrative (aria-hidden),
 * no numbers presented as real results.
 */
const frame = "mt-5 rounded-lg border border-border bg-bg/70 p-3";

export function AuditVisual() {
  return (
    <div className={frame} aria-hidden>
      {[["Consistency", "w-[86%]"], ["Format mix", "w-[64%]"], ["Conversion path", "w-[38%]"]].map(([label, w]) => (
        <div key={label} className="mb-2 last:mb-0">
          <div className="mb-1 text-[10px] font-medium text-muted">{label}</div>
          <div className="h-1.5 rounded-full bg-hover">
            <div className={`h-full rounded-full bg-primary/80 ${w}`} />
          </div>
        </div>
      ))}
    </div>
  );
}

export function PlanVisual() {
  return (
    <div className={frame} aria-hidden>
      <div className="flex gap-1.5">
        <span className="rounded-full bg-danger-soft px-2 py-0.5 text-[10px] font-medium text-danger">High priority</span>
        <span className="rounded-full bg-subtle px-2 py-0.5 text-[10px] font-medium text-fg-2 ring-1 ring-border">Low effort</span>
      </div>
      <div className="mt-2 h-2 w-4/5 rounded bg-fg/15" />
      <div className="mt-1.5 h-2 w-3/5 rounded bg-fg/10" />
    </div>
  );
}

export function StudioVisual() {
  return (
    <div className={frame} aria-hidden>
      <div className="h-2 w-11/12 rounded bg-fg/15" />
      <div className="mt-1.5 h-2 w-4/5 rounded bg-fg/10" />
      <div className="mt-1.5 h-2 w-2/3 rounded bg-fg/10" />
      <span className="mt-2.5 inline-flex items-center gap-1 rounded-full bg-warning-soft px-2 py-0.5 text-[10px] font-medium text-warning">
        <Flag className="size-2.5" /> Check this claim before posting
      </span>
    </div>
  );
}

export function CalendarVisual() {
  const filled = [1, 3, 4, 8, 10, 12];
  return (
    <div className={frame} aria-hidden>
      <div className="mb-2 flex items-center gap-1 text-[10px] font-medium text-muted">
        <CalendarDays className="size-3" /> This fortnight
      </div>
      <div className="grid grid-cols-7 gap-1">
        {Array.from({ length: 14 }, (_, i) => (
          <div key={i} className={`h-4 rounded ${filled.includes(i) ? "bg-primary/70" : "bg-hover"}`} />
        ))}
      </div>
    </div>
  );
}

export function AnalyticsVisual() {
  return (
    <div className={frame} aria-hidden>
      <svg viewBox="0 0 200 48" className="h-12 w-full" preserveAspectRatio="none">
        <defs>
          <linearGradient id="fv-fill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="#4f46e5" stopOpacity="0.18" />
            <stop offset="100%" stopColor="#4f46e5" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d="M0 38 L25 32 L50 34 L75 24 L100 27 L125 18 L150 20 L175 10 L200 12 L200 48 L0 48 Z" fill="url(#fv-fill)" />
        <path d="M0 38 L25 32 L50 34 L75 24 L100 27 L125 18 L150 20 L175 10 L200 12" fill="none" stroke="#4f46e5" strokeWidth="2" vectorEffect="non-scaling-stroke" />
      </svg>
    </div>
  );
}

export function FunnelVisual() {
  return (
    <div className={frame} aria-hidden>
      {[["Reach", "w-full"], ["Clicks", "w-3/5"], ["Leads", "w-2/5"], ["Sales", "w-1/5"]].map(([label, w]) => (
        <div key={label} className="mb-1.5 flex items-center gap-2 last:mb-0">
          <span className="w-10 text-[10px] font-medium text-muted">{label}</span>
          <div className="h-2.5 flex-1">
            <div className={`h-full rounded bg-primary/70 ${w}`} />
          </div>
        </div>
      ))}
    </div>
  );
}
