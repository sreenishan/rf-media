import Link from "next/link";
import {
  ArrowRight,
  CalendarDays,
  ChartLine,
  ClipboardCheck,
  Flag,
  IndianRupee,
  ListChecks,
  Pause,
  ShieldCheck,
  Sparkles,
  WandSparkles,
  Workflow,
} from "lucide-react";
import { SectionHeading, WIDE } from "@/components/marketing/section";
import { cn } from "@/lib/utils";
import { points, smoothPath } from "./chart";

/** Pastel clay tint per feature card, in order (like the app's stat tiles). */
const CLAY_TINTS = ["lavender", "pink", "sky", "mint", "peach", "lemon"];

const d = (ms: number) => ({ "--d": `${ms}ms` }) as React.CSSProperties;
const frame = "mt-6 rounded-2xl border border-[var(--mk-line)] bg-bg/60 p-4";

/* ---------- mini visuals (decorative, illustrative) ---------- */

function AuditVisual() {
  const score = 62;
  const full = 2 * Math.PI * 34;
  return (
    <div className={cn(frame, "flex items-center gap-5")} aria-hidden>
      <div className="relative size-24 shrink-0">
        <svg viewBox="0 0 84 84" className="size-full -rotate-90">
          <circle cx="42" cy="42" r="34" fill="none" stroke="var(--mk-line)" strokeWidth="8" />
          <circle
            cx="42"
            cy="42"
            r="34"
            fill="none"
            stroke="url(#mk-audit-ring)"
            strokeWidth="8"
            strokeLinecap="round"
            className="mk-ring"
            style={{ "--ring-full": full, "--ring-target": full * (1 - score / 100), "--d": "300ms" } as React.CSSProperties}
          />
          <defs>
            <linearGradient id="mk-audit-ring" x1="0" x2="1">
              <stop offset="0%" stopColor="#8b5cf6" />
              <stop offset="100%" stopColor="#ec4899" />
            </linearGradient>
          </defs>
        </svg>
        <span className="absolute inset-0 flex flex-col items-center justify-center">
          <span className="text-xl font-semibold text-fg tabular">{score}</span>
          <span className="text-[9px] text-muted">health score</span>
        </span>
      </div>
      <div className="min-w-0 flex-1 space-y-2.5">
        {[
          ["Engagement quality", 72, "bg-success"],
          ["Posting consistency", 55, "bg-warning"],
          ["Conversion path", 40, "bg-danger"],
        ].map(([label, v, color], i) => (
          <div key={label as string}>
            <div className="mb-1 flex justify-between text-[11px] text-muted">
              <span>{label}</span>
              <span className="tabular">{v}</span>
            </div>
            <div className="h-1.5 overflow-hidden rounded-full bg-[var(--mk-line)]">
              <div className={cn("mk-grow-x h-full rounded-full", color as string)} style={{ ...d(400 + i * 150), width: `${v}%` }} />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

function StudioVisual() {
  return (
    <div className={frame} aria-hidden>
      <div className="flex items-center gap-2 text-[11px] font-medium text-muted">
        <Sparkles className="size-3.5 text-[var(--mk-accent)]" /> Drafting for Instagram · friendly tone
      </div>
      <div className="mt-3 space-y-2">
        {["w-[92%]", "w-[78%]", "w-[64%]"].map((w, i) => (
          <div key={w} className={cn("mk-grow-x h-2 rounded-full bg-fg/12", w)} style={d(300 + i * 260)} />
        ))}
        <div className="flex items-center gap-1">
          <div className="mk-grow-x h-2 w-[40%] rounded-full bg-fg/12" style={d(1080)} />
          <span className="mk-caret ml-0.5 h-3.5 w-[2px] rounded bg-[var(--mk-accent)]" />
        </div>
      </div>
      <div className="mt-3.5 flex flex-wrap gap-1.5">
        <span className="mk-stagger inline-flex items-center gap-1 rounded-full bg-warning/12 px-2 py-0.5 text-[10.5px] font-semibold text-warning" style={d(1300)}>
          <Flag className="size-3" /> Check this claim before posting
        </span>
        {["7 days", "15 days", "30 days"].map((t, i) => (
          <span key={t} className={cn("mk-stagger rounded-full border px-2 py-0.5 text-[10.5px] font-medium", i === 2 ? "border-transparent bg-brand text-white" : "border-[var(--mk-line-strong)] text-muted")} style={d(1450 + i * 90)}>
            {t}
          </span>
        ))}
      </div>
    </div>
  );
}

function CalendarVisual() {
  const filled: Record<number, string> = { 1: "#d6286f", 3: "#0a66c2", 4: "#1877f2", 8: "#d6286f", 10: "#ff0000", 12: "#0a66c2" };
  return (
    <div className={frame} aria-hidden>
      <div className="mb-2.5 flex items-center justify-between text-[11px] font-medium text-muted">
        <span className="flex items-center gap-1">
          <CalendarDays className="size-3.5" /> Next two weeks
        </span>
        <span className="text-success">6 scheduled</span>
      </div>
      <div className="grid grid-cols-7 gap-1.5">
        {Array.from({ length: 14 }, (_, i) => (
          <div key={i} className="relative h-6 rounded-md bg-[var(--mk-line)]">
            {filled[i] && <span className="mk-stagger absolute inset-0 rounded-md" style={{ ...d(250 + i * 70), background: filled[i] }} />}
          </div>
        ))}
      </div>
    </div>
  );
}

function AnalyticsVisual() {
  const pts = points([18, 22, 20, 27, 25, 31, 34, 32, 39, 44], 220, 64, 50, 6);
  return (
    <div className={frame} aria-hidden>
      <svg viewBox="0 0 220 64" className="h-auto w-full overflow-visible">
        <defs>
          <linearGradient id="mk-feat-line" x1="0" x2="1">
            <stop offset="0%" stopColor="#8b5cf6" />
            <stop offset="100%" stopColor="#ec4899" />
          </linearGradient>
        </defs>
        <path d={smoothPath(pts)} pathLength={1} fill="none" stroke="url(#mk-feat-line)" strokeWidth="2.5" strokeLinecap="round" className="mk-draw" style={d(250)} />
      </svg>
      <div className="mt-3 flex h-10 items-end gap-1.5">
        {[40, 62, 48, 75, 58, 88, 70].map((h, i) => (
          <div key={i} className="mk-grow-y flex-1 rounded-t-[3px] bg-[linear-gradient(180deg,#8b5cf6,#c026d3)] opacity-80" style={{ ...d(500 + i * 70), height: `${h}%` }} />
        ))}
      </div>
    </div>
  );
}

function PlanVisual() {
  const rows = [
    ["Add a booking link to your bio", "High", "bg-danger/12 text-danger"],
    ["Post a Reel on Thursday evening", "Medium", "bg-warning/12 text-warning"],
    ["Repeat “Behind the scenes”", "Low", "bg-[var(--mk-line)] text-muted"],
  ];
  return (
    <div className={cn(frame, "space-y-2")} aria-hidden>
      {rows.map(([t, p, tone], i) => (
        <div key={t} className="mk-stagger flex items-center gap-2.5 rounded-xl border border-[var(--mk-line)] bg-surface px-3 py-2" style={d(250 + i * 180)}>
          <span className="flex size-4 items-center justify-center rounded-full border border-[var(--mk-line-strong)]" />
          <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-fg">{t}</span>
          <span className={cn("rounded-full px-1.5 py-0.5 text-[10px] font-semibold", tone)}>{p}</span>
        </div>
      ))}
    </div>
  );
}

function FunnelVisual() {
  const rows = [
    ["Reach", 100],
    ["Link clicks", 62],
    ["Leads", 34],
    ["Sales", 16],
  ] as const;
  return (
    <div className={cn(frame, "space-y-2")} aria-hidden>
      {rows.map(([label, w], i) => (
        <div key={label} className="flex items-center gap-3">
          <span className="w-16 shrink-0 text-[11px] font-medium text-muted">{label}</span>
          <div className="h-6 flex-1">
            <div className="mk-grow-x flex h-full items-center rounded-md bg-[linear-gradient(90deg,#7c3aed,#a21caf,#db2777)] pl-2 text-[10px] font-semibold text-white/90" style={{ ...d(250 + i * 160), width: `${w}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function AutomationVisual() {
  return (
    <div className={cn(frame, "space-y-2.5")} aria-hidden>
      <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-[var(--mk-line)] p-1 text-center text-[11px] font-semibold">
        <span className="rounded-lg bg-surface py-1.5 text-fg shadow-[var(--mk-shadow-card)]">Approval required</span>
        <span className="py-1.5 text-muted">Fully automatic</span>
      </div>
      <div className="mk-stagger flex items-center justify-between rounded-xl border border-[var(--mk-line)] bg-surface px-3 py-2 text-[12px]" style={d(300)}>
        <span className="flex items-center gap-1.5 font-medium text-fg">
          <Pause className="size-3.5 text-[var(--mk-accent)]" /> Pause publishing
        </span>
        <span className="relative h-4 w-7 rounded-full bg-[var(--mk-line-strong)]">
          <span className="absolute top-0.5 left-0.5 size-3 rounded-full bg-surface shadow" />
        </span>
      </div>
      <div className="mk-stagger flex items-center gap-1.5 text-[11px] text-muted" style={d(450)}>
        <ShieldCheck className="size-3.5 text-success" /> Nothing publishes without approval
      </div>
    </div>
  );
}

const FEATURES = [
  {
    icon: ClipboardCheck,
    title: "Account audit & AI report",
    text: "See profile gaps, posting consistency, format mix and outliers. The AI report explains what works, with every number taken from your own data.",
    visual: AuditVisual,
    span: "lg:col-span-3",
  },
  {
    icon: WandSparkles,
    title: "AI content studio & plans",
    text: "Hooks, captions and hashtags in your brand voice, or a full 7, 15 or 30-day plan. Claims that need checking are flagged before anything is posted.",
    visual: StudioVisual,
    span: "lg:col-span-3",
  },
  {
    icon: CalendarDays,
    title: "Calendar & publishing",
    text: "Month, week and list views, approvals, and scheduling through official integrations, with reminders where direct publishing isn't available.",
    visual: CalendarVisual,
    span: "lg:col-span-2",
  },
  {
    icon: ChartLine,
    title: "Analytics & best time",
    text: "Reach, engagement and follower trends with clear formulas and sync times. Posting times from your own data, with sample sizes.",
    visual: AnalyticsVisual,
    span: "lg:col-span-2",
  },
  {
    icon: ListChecks,
    title: "Growth action plan",
    text: "Prioritised next steps with evidence, effort and confidence. Accept, complete or dismiss them as you go.",
    visual: PlanVisual,
    span: "lg:col-span-2",
  },
  {
    icon: IndianRupee,
    title: "Campaigns, leads & revenue",
    text: "UTM links, click tracking and a lead log, so you can follow reach to clicks to leads to sales, with honest attribution caveats.",
    visual: FunnelVisual,
    span: "lg:col-span-4",
  },
  {
    icon: Workflow,
    title: "Automation you control",
    text: "Approval mode by default. Pause or stop all publishing in one click, and every change is in the audit log.",
    visual: AutomationVisual,
    span: "lg:col-span-2",
  },
];

const ALSO = ["Team roles & approvals", "White-label client reports", "Publishing log & retries", "Competitor benchmarks", "Recurring posts", "Content repurposing"];

export function Features() {
  return (
    <section id="features" className="relative scroll-mt-20 py-24 sm:py-32" data-live>
      <div aria-hidden className="mk-dots-bg pointer-events-none absolute inset-0 [mask-image:radial-gradient(ellipse_70%_55%_at_50%_45%,black,transparent)]" />
      <div className={cn(WIDE, "relative")}>
        <SectionHeading
          eyebrow="Everything in one place"
          title={
            <>
              From “what should I post?” to <span className="mk-gradient-text">measurable results</span>
            </>
          }
          description="Seven connected tools that cover the whole workflow, not just caption generation."
        />
        <div className="mt-14 grid gap-4 md:grid-cols-2 lg:grid-cols-6">
          {FEATURES.map((f, i) => (
            <div key={f.title} data-reveal data-anim className={cn(f.span, i === 6 && "md:col-span-2 lg:col-span-2")} style={d((i % 3) * 90)}>
              <article className="mk-card mk-spot mk-lift flex h-full flex-col rounded-[28px] p-6 sm:p-7" style={{ backgroundColor: `var(--color-clay-${CLAY_TINTS[i % CLAY_TINTS.length]})` }}>
                <div className="flex size-12 items-center justify-center rounded-2xl bg-surface text-[var(--mk-accent)] clay-sm">
                  <f.icon className="size-5" />
                </div>
                <h3 className="mt-5 text-[18px] font-extrabold tracking-tight text-fg">{f.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted">{f.text}</p>
                <div className="mt-auto">
                  <f.visual />
                </div>
              </article>
            </div>
          ))}
        </div>
        <div className="mt-10 flex flex-col items-center gap-5" data-reveal>
          <ul className="flex flex-wrap justify-center gap-2">
            {ALSO.map((t) => (
              <li key={t} className="rounded-full border border-[var(--mk-line)] bg-[var(--mk-glass)] px-3 py-1 text-[13px] text-fg-2">
                {t}
              </li>
            ))}
          </ul>
          <Link href="/features" className="group inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--mk-accent)]">
            Explore all features <ArrowRight className="mk-arrow size-4" />
          </Link>
        </div>
      </div>
    </section>
  );
}
