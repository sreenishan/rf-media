import Link from "next/link";
import { ArrowRight, CalendarCheck, Check, ClipboardCheck, Clock, Flag, PlayCircle } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { PlatformIcon } from "@/components/domain";
import { WIDE } from "@/components/marketing/section";
import { BRAND } from "@/lib/brand";
import { cn } from "@/lib/utils";

const d = (ms: number, extra: Record<string, string> = {}) => ({ "--d": `${ms}ms`, ...extra }) as React.CSSProperties;

// left %, top %, twinkle duration (s), delay (s). Fixed values keep server and client output identical.
const PARTICLES: [number, number, number, number][] = [
  [7, 24, 3.2, 0], [14, 66, 4.1, 0.8], [22, 40, 3.6, 1.6], [29, 80, 5, 0.4], [41, 14, 4.4, 2.2], [57, 10, 3.8, 1.1],
  [66, 72, 4.6, 0.2], [74, 32, 3.4, 1.9], [83, 58, 5.2, 0.7], [91, 20, 4, 1.3], [51, 88, 3.9, 2.6], [11, 90, 4.8, 1.5],
  [87, 86, 3.5, 0.9], [35, 54, 4.2, 2.9], [62, 44, 4.9, 0.5], [95, 46, 3.7, 2.1],
];

// Product events, not results: the floating chips never show numbers that could read as claims.
const CHIPS = [
  { platform: "instagram", icon: ClipboardCheck, title: "Audit complete", sub: "Last 90 days analysed", pos: "left-[2.5%] top-[26%]", delay: 0 },
  { platform: "youtube", icon: Clock, title: "Best time found", sub: "From your own posts", pos: "left-[6%] top-[58%]", delay: 1.4 },
  { platform: "linkedin", icon: CalendarCheck, title: "Post scheduled", sub: "Thu · 7:00 PM", pos: "right-[2.5%] top-[22%]", delay: 0.7 },
  { platform: "facebook", icon: Flag, title: "Claim flagged", sub: "Checked before posting", pos: "right-[6%] top-[55%]", delay: 2.1 },
];

const HEADLINE = ["Grow", "on", "social", "media", "with"];

/** Landing hero: headline, primary actions and an ambient "intelligence" backdrop. */
export function Hero() {
  return (
    <section className="mk-hero mk-has-intro relative isolate overflow-hidden" data-live aria-labelledby="hero-title">
      {/* ------- backdrop ------- */}
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        <div className="mk-grid-bg absolute inset-0 [mask-image:radial-gradient(ellipse_80%_62%_at_50%_0%,black_15%,transparent_72%)]" />
        <div className="mk-fade absolute inset-0" style={d(0)}>
          <div className="mk-blob -top-[24rem] left-1/2 h-[46rem] w-[min(78rem,160vw)] -translate-x-1/2" style={{ "--c": "var(--mk-glow-violet)" } as React.CSSProperties} />
          <div className="mk-blob top-[10rem] -left-48 h-[30rem] w-[40rem]" style={{ "--c": "var(--mk-glow-blue)", "--d": "-7s" } as React.CSSProperties} />
          <div className="mk-blob top-[4rem] -right-48 h-[32rem] w-[40rem]" style={{ "--c": "var(--mk-glow-indigo)", "--d": "-13s" } as React.CSSProperties} />
        </div>
        {/* "Intelligence" visual: orbit rings with pulsing nodes and a slow radar sweep. */}
        <div className="mk-fade absolute top-[-9rem] left-1/2 aspect-square w-[min(62rem,170vw)] -translate-x-1/2 sm:top-[-14rem]" style={d(200)}>
          <div
            className="mk-spin absolute inset-[16%] rounded-full [background:conic-gradient(from_0deg,transparent_0_72%,var(--mk-glow-violet)_94%,transparent)] [mask-image:radial-gradient(circle,black_40%,transparent_71%)]"
            style={{ "--dur": "16s" } as React.CSSProperties}
          />
          <svg viewBox="0 0 1000 1000" className="absolute inset-0 size-full [mask-image:radial-gradient(circle,black_30%,transparent_72%)]">
            {[200, 290, 380, 470].map((r, i) => (
              <circle key={r} cx="500" cy="500" r={r} fill="none" stroke="var(--mk-line-strong)" strokeDasharray={i % 2 ? "2 10" : undefined} />
            ))}
            {[
              [500 + 200 * Math.cos(0.9), 500 + 200 * Math.sin(0.9), 0],
              [500 + 290 * Math.cos(2.6), 500 + 290 * Math.sin(2.6), 0.6],
              [500 + 380 * Math.cos(0.25), 500 + 380 * Math.sin(0.25), 1.2],
              [500 + 290 * Math.cos(4.4), 500 + 290 * Math.sin(4.4), 1.8],
              [500 + 380 * Math.cos(3.4), 500 + 380 * Math.sin(3.4), 2.2],
              [500 + 470 * Math.cos(1.6), 500 + 470 * Math.sin(1.6), 0.9],
            ].map(([x, y, delay]) => (
              <g key={`${x.toFixed(0)}-${y.toFixed(0)}`}>
                <circle cx={x.toFixed(1)} cy={y.toFixed(1)} r="9" fill="var(--mk-accent)" opacity="0.35" className="mk-pulse" style={d(delay * 1000)} />
                <circle cx={x.toFixed(1)} cy={y.toFixed(1)} r="3.5" fill="var(--mk-accent)" />
              </g>
            ))}
          </svg>
        </div>
        {PARTICLES.map(([x, y, dur, delay]) => (
          <span
            key={`${x}-${y}`}
            className={cn("mk-twinkle absolute size-1 rounded-full bg-[var(--mk-particle)]", (x < 20 || x > 80) && "hidden sm:block")}
            style={{ left: `${x}%`, top: `${y}%`, "--dur": `${dur}s`, "--d": `${delay}s` } as React.CSSProperties}
          />
        ))}
        <div className="absolute inset-x-0 bottom-0 h-48 bg-[linear-gradient(to_bottom,transparent,var(--color-bg))]" />
      </div>

      {/* Floating product events (wide screens only, where there's room beside the headline). Anchored to
          a frame around the content, so on 2K/4K screens they stay near the headline instead of the edges. */}
      <div aria-hidden className="pointer-events-none absolute inset-0 z-10 mx-auto hidden max-w-[1480px] min-[1360px]:block">
        {CHIPS.map((c, i) => (
          <div key={c.title} className={cn("absolute", c.pos)}>
            <div className="mk-pop" style={d(900 + i * 140)}>
              <div className="mk-float" style={d(c.delay * 1000)}>
                <div className="mk-glass flex items-center gap-3 rounded-2xl py-2.5 pr-4 pl-2.5 shadow-[var(--mk-shadow-card)]">
                  <PlatformIcon platform={c.platform} />
                  <div>
                    <p className="flex items-center gap-1.5 text-[13px] font-semibold text-fg">
                      <c.icon className="size-3.5 text-[var(--mk-accent)]" /> {c.title}
                    </p>
                    <p className="text-[11.5px] text-muted">{c.sub}</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        ))}
      </div>

      {/* ------- content ------- */}
      <div className={cn(WIDE, "relative pt-14 pb-12 sm:pt-20 lg:pt-28")}>
        <div className="mx-auto max-w-[56rem] text-center">
          <Link
            href="/features"
            className="mk-pop mk-glass group inline-flex max-w-full items-center gap-2.5 rounded-full py-1 pr-3 pl-1 text-[13px] font-medium text-fg-2 shadow-[var(--mk-shadow-card)] transition-colors hover:text-fg"
            style={d(60)}
          >
            <span className="rounded-full bg-brand-gradient px-2.5 py-0.5 text-[11px] font-semibold text-white">New</span>
            <span className="truncate">AI content plans for 7, 15 or 30 days</span>
            <ArrowRight className="mk-arrow size-3.5 shrink-0 text-muted" aria-hidden />
          </Link>

          <h1 id="hero-title" className="mt-7 text-[clamp(2.65rem,1.1rem+5.9vw,6rem)] leading-[1.02] font-semibold tracking-[-0.048em] text-balance text-fg">
            {HEADLINE.map((w, i) => (
              <span key={w}>
                <span className="mk-rise inline-block" style={d(120 + i * 70)}>
                  {w}
                </span>{" "}
              </span>
            ))}
            <span className="mk-rise inline-block" style={d(120 + HEADLINE.length * 70)}>
              <span className="mk-gradient-text">evidence</span>,
            </span>{" "}
            <span className="mk-rise inline-block" style={d(120 + (HEADLINE.length + 1) * 70)}>
              not
            </span>{" "}
            <span className="mk-rise inline-block" style={d(120 + (HEADLINE.length + 2) * 70)}>
              guesswork
            </span>
          </h1>

          <p className="mk-rise mx-auto mt-6 max-w-2xl text-[16px] leading-relaxed text-pretty text-muted sm:text-[19px]" style={d(640)}>
            {BRAND.statement}
          </p>

          <div className="mk-rise mt-9 flex flex-col items-stretch justify-center gap-3 min-[440px]:flex-row min-[440px]:items-center" style={d(760)}>
            <ButtonLink
              href="/sign-up"
              size="lg"
              className="mk-shine mk-shine-idle h-12 rounded-full px-7 text-[15px] shadow-[0_14px_40px_-12px_rgb(99_102_241/0.75)] transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-[0_18px_50px_-12px_rgb(124_58_237/0.85)]"
            >
              Start free trial <ArrowRight className="mk-arrow" />
            </ButtonLink>
            <ButtonLink href="/demo" size="lg" variant="ghost" className="mk-glass h-12 rounded-full px-6 text-[15px] text-fg hover:bg-[var(--mk-line)] hover:text-fg">
              <PlayCircle className="text-[var(--mk-accent)]" /> See a sample report
            </ButtonLink>
          </div>

          <ul className="mk-rise mt-7 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-[13px] text-muted" style={d(860)}>
            {["14-day free trial", "No card required", "Official platform integrations only"].map((t) => (
              <li key={t} className="flex items-center gap-1.5">
                <span className="flex size-4 items-center justify-center rounded-full bg-success/15">
                  <Check className="size-2.5 text-success" />
                </span>
                {t}
              </li>
            ))}
          </ul>

          <div className="mt-10 flex flex-wrap items-center justify-center gap-2.5" aria-label="Supported platforms">
            <span className="mk-fade mr-1 text-[11px] font-semibold tracking-[0.12em] text-muted uppercase" style={d(940)}>
              Works with
            </span>
            {["instagram", "facebook", "linkedin", "youtube"].map((p, i) => (
              <span key={p} className="mk-pop" style={d(980 + i * 90)}>
                <span className="mk-float block" style={d(i * 600)}>
                  <PlatformIcon platform={p} className="shadow-[0_6px_20px_-8px_rgb(0_0_0/0.5)] transition-transform duration-300 hover:scale-110" />
                </span>
              </span>
            ))}
            <span className="mk-fade ml-1 text-xs text-muted" style={d(1360)}>
              + more planned
            </span>
          </div>
        </div>
      </div>
    </section>
  );
}
