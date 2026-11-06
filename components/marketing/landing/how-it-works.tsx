import { Check, CheckCircle2, Clock, KeyRound, RefreshCw, Sparkles } from "lucide-react";
import { PlatformIcon } from "@/components/domain";
import { LogoMark } from "@/components/logo";
import { SectionHeading, WIDE } from "@/components/marketing/section";
import { cn } from "@/lib/utils";

const d = (ms: number) => ({ "--d": `${ms}ms` }) as React.CSSProperties;
const scene = "mt-6 rounded-2xl border border-[var(--mk-line)] bg-bg/60 p-4";

function ConnectScene() {
  return (
    <div className={scene} aria-hidden>
      <div className="flex items-center justify-center gap-3">
        <LogoMark className="size-8 rounded-lg [&_svg]:size-4" />
        <span className="flex gap-1">
          {[0, 1, 2].map((i) => (
            <span key={i} className="mk-twinkle size-1 rounded-full bg-[var(--mk-accent)]" style={{ "--dur": "1.4s", "--d": `${i * 0.2}s` } as React.CSSProperties} />
          ))}
        </span>
        <PlatformIcon platform="linkedin" />
      </div>
      <p className="mt-3 text-center text-[12px] font-semibold text-fg">RF Media would like to:</p>
      <ul className="mt-2 space-y-1.5">
        {["Read your profile and posts", "Publish posts you approve"].map((t, i) => (
          <li key={t} className="mk-stagger flex items-center gap-2 text-[11.5px] text-fg-2" style={d(400 + i * 160)}>
            <CheckCircle2 className="size-3.5 shrink-0 text-success" /> {t}
          </li>
        ))}
      </ul>
      <div className="mk-stagger mt-3 grid grid-cols-2 gap-1.5 text-center text-[11px] font-semibold" style={d(750)}>
        <span className="rounded-lg border border-[var(--mk-line-strong)] py-1.5 text-muted">Cancel</span>
        <span className="rounded-lg bg-brand py-1.5 text-white">Allow</span>
      </div>
    </div>
  );
}

function PlanScene() {
  const rows = [
    ["instagram", "Mon", "3 cake mistakes to avoid"],
    ["facebook", "Wed", "How our sourdough is made"],
    ["linkedin", "Fri", "We're hiring: morning baker"],
  ] as const;
  return (
    <div className={scene} aria-hidden>
      <div className="flex items-center justify-between text-[11px] font-medium text-muted">
        <span className="flex items-center gap-1.5">
          <Sparkles className="size-3.5 text-[var(--mk-accent)]" /> 7-day plan
        </span>
        <span>From your audit</span>
      </div>
      <ul className="mt-3 space-y-1.5">
        {rows.map(([p, day, t], i) => (
          <li key={t} className="mk-stagger flex items-center gap-2 rounded-lg border border-[var(--mk-line)] bg-surface px-2.5 py-1.5 text-[11.5px]" style={d(300 + i * 160)}>
            <span className="w-7 font-semibold text-muted">{day}</span>
            <PlatformIcon platform={p} size="sm" />
            <span className="min-w-0 truncate text-fg-2">{t}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function PublishScene() {
  const steps = [
    { icon: Clock, label: "Scheduled · Thu 7:00 PM", tone: "text-[var(--mk-accent)]" },
    { icon: RefreshCw, label: "Publishing via official API", tone: "text-info" },
    { icon: CheckCircle2, label: "Published · confirmed by LinkedIn", tone: "text-success" },
  ];
  return (
    <div className={scene} aria-hidden>
      <ol className="relative space-y-3 pl-6">
        <span className="absolute top-1.5 bottom-1.5 left-[7px] w-px bg-[var(--mk-line-strong)]" />
        {steps.map((s, i) => (
          <li key={s.label} className="mk-stagger relative flex items-center gap-2 text-[11.5px] text-fg-2" style={d(300 + i * 280)}>
            <span className="absolute -left-6 flex size-4 items-center justify-center rounded-full bg-surface ring-1 ring-[var(--mk-line-strong)]">
              <s.icon className={cn("size-3", s.tone)} />
            </span>
            {s.label}
          </li>
        ))}
      </ol>
      <p className="mk-stagger mt-3 rounded-lg bg-success/10 px-2.5 py-1.5 text-[11px] font-medium text-success" style={d(1200)}>
        Results flow back into next week&apos;s plan
      </p>
    </div>
  );
}

const STEPS = [
  {
    n: "01",
    icon: KeyRound,
    title: "Connect your accounts",
    text: "Sign in with each platform's official login. No passwords are stored, and you can disconnect at any time.",
    scene: ConnectScene,
  },
  {
    n: "02",
    icon: Sparkles,
    title: "Understand & plan",
    text: "Run an audit, read your AI account report, and get a 7, 15 or 30-day content plan built from your own results.",
    scene: PlanScene,
  },
  {
    n: "03",
    icon: CheckCircle2,
    title: "Publish & improve",
    text: "Approve and schedule. Posts go out through official APIs, results come back, and next week's plan gets sharper.",
    scene: PublishScene,
  },
];

export function HowItWorks() {
  return (
    <section id="how-it-works" className="relative scroll-mt-20 overflow-hidden border-y border-[var(--mk-line)] bg-surface/40 py-24 sm:py-32" data-live>
      <div aria-hidden className="mk-blob -top-40 -right-40 h-[30rem] w-[36rem]" style={{ "--c": "var(--mk-glow-blue)" } as React.CSSProperties} />
      <div className={cn(WIDE, "relative")}>
        <SectionHeading eyebrow="How it works" title="Three steps to a weekly growth loop" description="Set up in minutes. Each cycle uses your latest results to shape the next one." />

        <div data-anim className="relative mt-16">
          {/* Connector: drawn across on desktop, down the side on phones and tablets. */}
          <svg aria-hidden viewBox="0 0 1000 8" preserveAspectRatio="none" className="absolute top-[22px] right-[16%] left-[16%] hidden h-2 w-[68%] lg:block">
            <defs>
              {/* userSpaceOnUse: a horizontal line has a zero-height bounding box, which hides bounding-box gradients. */}
              <linearGradient id="mk-steps-line" gradientUnits="userSpaceOnUse" x1="0" y1="4" x2="1000" y2="4">
                <stop offset="0%" stopColor="#8b5cf6" />
                <stop offset="100%" stopColor="#3b82f6" />
              </linearGradient>
            </defs>
            <path d="M0,4 L1000,4" pathLength={1} stroke="url(#mk-steps-line)" strokeWidth="2" className="mk-draw" style={d(200)} />
          </svg>
          <span aria-hidden className="mk-grow-y absolute top-6 bottom-6 left-[22px] w-px origin-top bg-[linear-gradient(180deg,#8b5cf6,#3b82f6)] lg:hidden" style={{ transformOrigin: "top" }} />

          <ol className="grid gap-10 lg:grid-cols-3 lg:gap-6">
            {STEPS.map((s, i) => (
              <li key={s.n} className="relative flex flex-col pl-16 lg:pl-0" data-reveal style={d(150 + i * 200)}>
                <div className="absolute top-0 left-0 lg:static lg:mx-auto lg:mb-6 lg:w-fit">
                  <span className="relative flex size-11 items-center justify-center rounded-full border border-[var(--mk-line-strong)] bg-[var(--mk-panel)] text-[13px] font-semibold text-fg shadow-[0_0_0_6px_var(--color-bg)] backdrop-blur">
                    <span className="mk-pulse absolute inset-0 rounded-full bg-[var(--mk-glow-violet)]" style={d(i * 700)} />
                    <span className="relative tabular">{s.n}</span>
                  </span>
                </div>
                <div className="mk-card mk-spot mk-lift flex-1 rounded-3xl p-6 lg:text-center">
                  <h3 className="flex items-center gap-2 text-lg font-semibold tracking-tight text-fg lg:justify-center">
                    <s.icon className="size-5 text-[var(--mk-accent)]" /> {s.title}
                  </h3>
                  <p className="mt-2 text-sm leading-relaxed text-muted">{s.text}</p>
                  <div className="text-left">
                    <s.scene />
                  </div>
                </div>
              </li>
            ))}
          </ol>
        </div>
        <p className="mt-12 text-center" data-reveal>
          <span className="inline-flex items-center gap-2 rounded-full border border-[var(--mk-line)] bg-[var(--mk-glass)] px-4 py-1.5 text-[13px] text-fg-2">
            <RefreshCw className="mk-spin size-3.5 text-[var(--mk-accent)]" style={{ "--dur": "6s" } as React.CSSProperties} /> Repeats every week, using your latest
            results <Check className="size-3.5 text-success" />
          </span>
        </p>
      </div>
    </section>
  );
}
