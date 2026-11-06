import { KeyRound } from "lucide-react";
import { LogoMark } from "@/components/logo";
import { PlatformIcon } from "@/components/domain";
import { SectionHeading, WIDE } from "@/components/marketing/section";
import { getPlatform } from "@/lib/platforms";
import { cn } from "@/lib/utils";

const d = (ms: number) => ({ "--d": `${ms}ms` }) as React.CSSProperties;

// Honest status: these four connect through official sign-in today; the rest are planned.
const PLATFORMS = [
  { id: "instagram", sub: "Professional accounts", live: true },
  { id: "linkedin", sub: "Profiles & Company Pages", live: true },
  { id: "youtube", sub: "Channels", live: true },
  { id: "x", sub: "Planned", live: false },
  { id: "pinterest", sub: "Planned", live: false },
  { id: "tiktok", sub: "Planned", live: false },
  { id: "facebook", sub: "Pages", live: true },
];

const SIZE = 520;
const C = SIZE / 2;
const R = 190;
const nodes = PLATFORMS.map((p, i) => {
  const a = ((-90 + (i * 360) / PLATFORMS.length) * Math.PI) / 180;
  return { ...p, x: C + R * Math.cos(a), y: C + R * Math.sin(a) };
});

export function Integrations() {
  return (
    <section id="integrations" className={cn(WIDE, "relative scroll-mt-20 py-24 sm:py-32")} data-live>
      <div className="grid items-center gap-16 lg:grid-cols-[1fr_1.05fr]">
        <div>
          <SectionHeading
            align="left"
            eyebrow="Integrations"
            title="Connects the official way. Never with your password."
            description="Accounts connect through each platform's own sign-in. You see every permission and why it's needed, and you can disconnect at any time."
          />
          <ul className="mt-9 grid gap-2.5 sm:grid-cols-2">
            {PLATFORMS.map((p, i) => {
              const meta = getPlatform(p.id);
              return (
                <li key={p.id} data-reveal style={d(i * 60)}>
                  <div className={cn("mk-card mk-lift flex items-center gap-3 rounded-2xl px-3.5 py-3", !p.live && "opacity-70")}>
                    <PlatformIcon platform={p.id} className={cn(!p.live && "grayscale-[0.6]")} />
                    <div className="min-w-0 flex-1">
                      <p className="text-sm leading-tight font-semibold text-fg">{meta.name}</p>
                      <p className="mt-0.5 text-xs leading-snug text-muted">{p.sub}</p>
                    </div>
                    <span
                      className={cn(
                        "shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-semibold",
                        p.live ? "bg-success/12 text-success" : "bg-[var(--mk-line)] text-muted",
                      )}
                    >
                      {p.live ? "Official API" : "Planned"}
                    </span>
                  </div>
                </li>
              );
            })}
          </ul>
          <p className="mt-6 flex max-w-xl items-start gap-2.5 text-[13px] leading-relaxed text-muted" data-reveal style={d(200)}>
            <KeyRound className="mt-0.5 size-4 shrink-0 text-[var(--mk-accent)]" />
            Direct publishing and analytics import depend on each platform&apos;s approval. Where direct publishing isn&apos;t available yet, you get a reminder with
            the post ready to paste.
          </p>
        </div>

        {/* Hub diagram */}
        <div data-anim className="relative mx-auto aspect-square w-full max-w-[min(520px,88vw)]" aria-hidden>
          <div className="mk-blob inset-[15%]" style={{ "--c": "var(--mk-glow-violet)" } as React.CSSProperties} />
          <svg viewBox={`0 0 ${SIZE} ${SIZE}`} className="absolute inset-0 size-full overflow-visible">
            <defs>
              <linearGradient id="mk-beam" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={SIZE} y2={SIZE}>
                <stop offset="0%" stopColor="#a78bfa" />
                <stop offset="100%" stopColor="#60a5fa" />
              </linearGradient>
            </defs>
            <g className="mk-spin" style={{ "--dur": "80s", transformOrigin: `${C}px ${C}px` } as React.CSSProperties}>
              <circle cx={C} cy={C} r={R} fill="none" stroke="var(--mk-line-strong)" strokeDasharray="3 9" />
            </g>
            <circle cx={C} cy={C} r={112} fill="none" stroke="var(--mk-line)" />
            <circle cx={C} cy={C} r={250} fill="none" stroke="var(--mk-line)" className="mk-fade-in" />
            {nodes.map((n, i) =>
              n.live ? (
                <g key={n.id}>
                  <path d={`M${n.x},${n.y} L${C},${C}`} pathLength={1} stroke="var(--mk-line-strong)" strokeWidth="1.5" fill="none" className="mk-draw" style={d(200 + i * 120)} />
                  <path
                    d={`M${n.x},${n.y} L${C},${C}`}
                    pathLength={1}
                    stroke="url(#mk-beam)"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    fill="none"
                    className="mk-beam"
                    style={{ "--d": `${i * 0.55}s`, "--dur": "2.8s" } as React.CSSProperties}
                  />
                </g>
              ) : (
                <path key={n.id} d={`M${n.x},${n.y} L${C},${C}`} stroke="var(--mk-line)" strokeWidth="1.25" strokeDasharray="4 7" fill="none" className="mk-fade-in" style={d(500 + i * 80)} />
              ),
            )}
          </svg>

          {/* Hub */}
          <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
            <span className="mk-pulse absolute inset-0 rounded-[22px] bg-[var(--mk-glow-violet)]" />
            <span className="mk-pulse absolute inset-0 rounded-[22px] bg-[var(--mk-glow-violet)]" style={d(1300)} />
            <div className="mk-stagger relative flex size-20 items-center justify-center rounded-[22px] border border-[var(--mk-glass-border)] bg-[var(--mk-panel)] shadow-[0_0_60px_-10px_rgb(124_58_237/0.6)] backdrop-blur sm:size-24" style={d(100)}>
              <LogoMark className="size-11 rounded-xl sm:size-14 [&_svg]:size-6 sm:[&_svg]:size-7" />
            </div>
          </div>

          {/* Platform nodes */}
          {nodes.map((n, i) => (
            <div key={n.id} className="absolute -translate-x-1/2 -translate-y-1/2" style={{ left: `${(n.x / SIZE) * 100}%`, top: `${(n.y / SIZE) * 100}%` }}>
              <div className="mk-stagger" style={d(300 + i * 110)}>
                <div className="mk-float" style={d(i * 700)}>
                  <div
                    className={cn(
                      "flex size-12 items-center justify-center rounded-2xl border border-[var(--mk-glass-border)] bg-[var(--mk-panel)] shadow-[var(--mk-shadow-card)] backdrop-blur sm:size-16",
                      !n.live && "opacity-55 grayscale-[0.7]",
                    )}
                  >
                    <PlatformIcon platform={n.id} className="sm:size-10 sm:text-[13px]" />
                  </div>
                  {!n.live && <p className="mt-1 text-center text-[10px] font-medium text-muted">Soon</p>}
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
