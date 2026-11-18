"use client";

import * as React from "react";
import Link from "next/link";
import { ArrowRight, BriefcaseBusiness, Building2, Check, CheckCircle2, Clock, FileText, Link2, UserRound } from "lucide-react";
import { PlatformIcon } from "@/components/domain";
import { cn } from "@/lib/utils";

function BusinessScene() {
  const rows = [
    ["Link clicks", "1,204", "w-full"],
    ["Enquiries", "86", "w-[58%]"],
    ["Won", "19", "w-[26%]"],
  ];
  return (
    <div className="space-y-3">
      <div className="flex items-center gap-2 text-[12px] font-medium text-muted">
        <Link2 className="size-3.5 text-[var(--mk-accent)]" /> Tracked link · Weekend brunch campaign
      </div>
      {rows.map(([label, v, w], i) => (
        <div key={label} className="mk-panel-in" style={{ animationDelay: `${120 + i * 120}ms` }}>
          <div className="mb-1 flex justify-between text-[12px]">
            <span className="text-fg-2">{label}</span>
            <span className="font-semibold text-fg tabular">{v}</span>
          </div>
          <div className="h-2.5 rounded-full bg-[var(--mk-line)]">
            <div className={cn("h-full rounded-full bg-[linear-gradient(90deg,#7c3aed,#a21caf,#db2777)]", w)} />
          </div>
        </div>
      ))}
      <p className="text-[11px] text-muted">Revenue is what your team records against leads, not verified payments.</p>
    </div>
  );
}

function AgencyScene() {
  const clients = [
    ["Crumb & Co.", "instagram", "2 posts awaiting client approval", "bg-warning/12 text-warning", Clock],
    ["Northside Dental", "facebook", "Monthly report sent", "bg-success/12 text-success", FileText],
    ["Bloom Café", "linkedin", "Week planned · 7 posts", "bg-primary/12 text-[var(--mk-accent)]", CheckCircle2],
  ] as const;
  return (
    <ul className="space-y-2">
      {clients.map(([name, p, status, tone, Icon], i) => (
        <li key={name} className="mk-panel-in flex items-center gap-3 rounded-xl border border-[var(--mk-line)] bg-surface px-3 py-2.5" style={{ animationDelay: `${120 + i * 120}ms` }}>
          <PlatformIcon platform={p} size="sm" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[13px] font-semibold text-fg">{name}</span>
            <span className={cn("mt-0.5 inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10.5px] font-semibold", tone)}>
              <Icon className="size-3" /> {status}
            </span>
          </span>
        </li>
      ))}
    </ul>
  );
}

function CreatorScene() {
  const formats = [
    ["Reels", 92],
    ["Carousels", 71],
    ["Single images", 44],
  ] as const;
  return (
    <div className="space-y-3">
      <p className="text-[12px] font-medium text-muted">Engagement by format · last 90 days</p>
      {formats.map(([label, v], i) => (
        <div key={label} className="mk-panel-in flex items-center gap-3" style={{ animationDelay: `${120 + i * 120}ms` }}>
          <span className="w-24 shrink-0 text-[12px] text-fg-2">{label}</span>
          <div className="h-2.5 flex-1 rounded-full bg-[var(--mk-line)]">
            <div className="h-full rounded-full bg-[linear-gradient(90deg,#7c3aed,#ec4899)]" style={{ width: `${v}%` }} />
          </div>
        </div>
      ))}
      <p className="flex items-center gap-1.5 text-[12px] text-fg-2">
        <CheckCircle2 className="size-3.5 text-success" /> Plan more Reels around “Behind the scenes”
      </p>
    </div>
  );
}

const CASES = [
  {
    key: "business",
    label: "Businesses",
    icon: BriefcaseBusiness,
    title: "Turn followers into enquiries",
    points: [
      "Tracked links and a lead log connect posts to enquiries and sales",
      "Post consistently without hiring a full team",
      "Approvals so nothing goes out without sign-off",
      "Reports you can share with owners and partners",
    ],
    plan: "Growth",
    scene: BusinessScene,
  },
  {
    key: "agency",
    label: "Agencies",
    icon: Building2,
    title: "Run every client from one place",
    points: [
      "A workspace per client, with an overview across all of them",
      "Client and approver roles for sign-off before anything is scheduled",
      "White-label reports with your own name, colour and logo",
      "Publishing log, retries and automation controls per client",
    ],
    plan: "Agency",
    scene: AgencyScene,
  },
  {
    key: "creator",
    label: "Creators",
    icon: UserRound,
    title: "Find what your audience responds to",
    points: [
      "See which formats and topics perform on your own accounts",
      "Plan 7, 15 or 30 days of ideas around your content pillars",
      "Repurpose one idea across platforms in minutes",
      "Post when your own audience is most active",
    ],
    plan: "Starter",
    scene: CreatorScene,
  },
];

export function UseCases() {
  const [active, setActive] = React.useState(0);
  const [touched, setTouched] = React.useState(false);
  const c = CASES[active]!;
  const tabs = React.useRef<(HTMLButtonElement | null)[]>([]);

  const onKeyDown = (e: React.KeyboardEvent, i: number) => {
    const next = e.key === "ArrowRight" ? (i + 1) % CASES.length : e.key === "ArrowLeft" ? (i - 1 + CASES.length) % CASES.length : null;
    if (next === null) return;
    e.preventDefault();
    setActive(next);
    setTouched(true);
    tabs.current[next]?.focus();
  };

  return (
    <div>
      <div role="tablist" aria-label="Who it's for" className="relative mx-auto grid max-w-md grid-cols-3 rounded-full border border-[var(--mk-line)] bg-[var(--mk-glass)] p-1 backdrop-blur" data-reveal>
        <span
          aria-hidden
          className="absolute inset-y-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-full bg-brand-gradient shadow-[0_8px_24px_-8px_rgb(124_58_237/0.7)] transition-transform duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]"
          style={{ transform: `translateX(${active * 100}%)` }}
        />
        {CASES.map((x, i) => (
          <button
            key={x.key}
            ref={(el) => {
              tabs.current[i] = el;
            }}
            type="button"
            role="tab"
            id={`uc-tab-${x.key}`}
            aria-selected={active === i}
            aria-controls="uc-panel"
            tabIndex={active === i ? 0 : -1}
            onClick={() => {
              setActive(i);
              setTouched(true);
            }}
            onKeyDown={(e) => onKeyDown(e, i)}
            className={cn("relative flex items-center justify-center gap-1.5 rounded-full px-2 py-2.5 text-[13px] font-semibold transition-colors sm:text-sm", active === i ? "text-white" : "text-muted hover:text-fg")}
          >
            <x.icon className="hidden size-4 min-[400px]:block" /> {x.label}
          </button>
        ))}
      </div>

      <div id="uc-panel" role="tabpanel" aria-labelledby={`uc-tab-${c.key}`} className="mt-10" data-reveal>
        <div key={c.key} className={cn("grid items-center gap-8 lg:grid-cols-[1.1fr_1fr] lg:gap-14", touched && "mk-panel-in")}>
          <div>
            <h3 className="text-[clamp(1.5rem,1.2rem+1.2vw,2.1rem)] leading-tight font-semibold tracking-[-0.03em] text-fg">{c.title}</h3>
            <ul className="mt-6 space-y-3.5">
              {c.points.map((p) => (
                <li key={p} className="flex gap-3 text-[15px] leading-relaxed text-fg-2">
                  <span className="mt-1 flex size-5 shrink-0 items-center justify-center rounded-full bg-[var(--mk-line)] ring-1 ring-[var(--mk-line-strong)]">
                    <Check className="size-3 text-[var(--mk-accent)]" />
                  </span>
                  {p}
                </li>
              ))}
            </ul>
            <Link href="/pricing" className="group mt-7 inline-flex items-center gap-1.5 text-sm font-semibold text-[var(--mk-accent)]">
              Usually a fit: the {c.plan} plan <ArrowRight className="mk-arrow size-4" />
            </Link>
          </div>
          <div className="mk-card mk-spot relative rounded-3xl p-5 sm:p-6" aria-hidden>
            <div className="absolute -inset-px -z-10 rounded-3xl bg-[radial-gradient(60%_60%_at_80%_0%,var(--mk-glow-violet),transparent)]" />
            <p className="mb-4 flex items-center justify-between text-[11px] font-semibold tracking-[0.08em] text-muted uppercase">
              {c.label} <span className="rounded-full bg-warning/12 px-2 py-0.5 tracking-normal text-warning normal-case">Sample</span>
            </p>
            <c.scene />
          </div>
        </div>
      </div>
    </div>
  );
}
