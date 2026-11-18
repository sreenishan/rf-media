import * as React from "react";
import { ArrowRight, Check } from "lucide-react";
import { ButtonLink } from "@/components/ui/button";
import { Accordion } from "@/components/marketing/accordion";
import { cn } from "@/lib/utils";

/** Page width for marketing content. Tailwind classes, so pages can still narrow a section (e.g. max-w-3xl). */
export const CONTAINER = "mx-auto w-full max-w-[1200px] px-5 sm:px-8";
/** Landing sections also grow a little on very large screens (2K/4K). */
export const WIDE = cn(CONTAINER, "min-[1800px]:max-w-[1360px]");

const delay = (ms: number) => ({ "--d": `${ms}ms` }) as React.CSSProperties;

export function Section({ className, children, id }: { className?: string; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} className={cn(CONTAINER, "scroll-mt-20 py-20 sm:py-28", className)}>
      {children}
    </section>
  );
}

export function SectionHeading({
  eyebrow,
  title,
  description,
  align = "center",
  size = "md",
}: {
  eyebrow?: string;
  title: React.ReactNode;
  description?: React.ReactNode;
  align?: "center" | "left";
  /** "sm" for sub-section headings that sit under a page hero, so they stay smaller than the H1. */
  size?: "md" | "sm";
}) {
  return (
    <div className={cn("max-w-3xl", align === "center" && "mx-auto text-center")}>
      {eyebrow && (
        <p className="mk-eyebrow" data-reveal>
          {eyebrow}
        </p>
      )}
      <h2
        data-reveal
        style={delay(70)}
        className={cn(
          "mt-4 font-semibold tracking-[-0.035em] text-balance text-fg",
          size === "sm" ? "text-[clamp(1.6rem,1.2rem+1.4vw,2.25rem)]" : "text-[clamp(2rem,1.25rem+2.7vw,3.5rem)]",
          // Keep leading after the size classes: twMerge drops an earlier leading-* when a text-* size follows.
          "leading-[1.06]",
        )}
      >
        {title}
      </h2>
      {description && (
        <p data-reveal style={delay(140)} className={cn("mt-4 text-[15px] leading-relaxed text-pretty text-muted sm:text-[17px]", align === "center" && "mx-auto max-w-2xl")}>
          {description}
        </p>
      )}
    </div>
  );
}

export function PageHero({ eyebrow, title, description, children }: { eyebrow?: string; title: string; description?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <div className="relative overflow-hidden border-b border-[var(--mk-line)]" data-live>
      <div aria-hidden className="mk-grid-bg pointer-events-none absolute inset-0 [mask-image:radial-gradient(ellipse_65%_75%_at_50%_0%,black,transparent)]" />
      <div aria-hidden className="mk-blob -top-56 left-1/2 h-[30rem] w-[min(48rem,120vw)] -translate-x-1/2" style={{ "--c": "var(--mk-glow-violet)" } as React.CSSProperties} />
      <div className="relative mx-auto max-w-3xl px-5 py-16 text-center sm:px-8 sm:py-24">
        {eyebrow && <p className="mk-eyebrow mk-rise">{eyebrow}</p>}
        <h1 className="mk-rise mt-4 text-[clamp(2.25rem,1.45rem+3vw,3.75rem)] leading-[1.05] font-semibold tracking-[-0.04em] text-balance text-fg" style={delay(80)}>
          {title}
        </h1>
        {description && (
          <p className="mk-rise mx-auto mt-5 max-w-2xl text-[15px] leading-relaxed text-pretty text-muted sm:text-[17px]" style={delay(160)}>
            {description}
          </p>
        )}
        {children && (
          <div className="mk-rise" style={delay(240)}>
            {children}
          </div>
        )}
      </div>
    </div>
  );
}

const CTA_SECONDARY = { href: "/features", label: "See all features" };

/** Closing call to action. Always a violet clay slab, in both themes, with slow moving light. */
export function CtaBand({
  title = "See what's working on your accounts",
  description = "Start a 14-day trial. No card required. Connect an account, run an audit, and plan your first week of content.",
  secondary = CTA_SECONDARY,
  className,
}: {
  title?: string;
  description?: string;
  /** Second button; pass null to show only the trial CTA. */
  secondary?: { href: string; label: string } | null;
  /** Merged onto the wrapping Section, e.g. to add top space after a bordered band. */
  className?: string;
}) {
  return (
    <Section className={cn("pt-0 sm:pt-0", className)}>
      <div
        data-reveal="scale"
        data-live
        className="relative isolate overflow-hidden rounded-[36px] bg-[linear-gradient(135deg,#6d28d9,#7e22ce_55%,#9d174d)] px-6 py-16 text-center shadow-[0_40px_90px_-30px_rgb(109_40_217/0.65),inset_0_3px_2px_rgb(255_255_255/0.28),inset_0_-10px_24px_rgb(40_10_90/0.45)] sm:px-12 sm:py-24"
      >
        <div aria-hidden className="mk-blob -top-40 -left-20 h-[26rem] w-[34rem]" style={{ "--c": "rgb(139 92 246 / 0.55)" } as React.CSSProperties} />
        <div aria-hidden className="mk-blob -right-24 -bottom-48 h-[28rem] w-[36rem]" style={{ "--c": "rgb(236 72 153 / 0.45)", "--d": "-6s" } as React.CSSProperties} />
        <div aria-hidden className="mk-blob top-1/3 left-1/2 h-[18rem] w-[26rem] -translate-x-1/2" style={{ "--c": "rgb(192 38 211 / 0.4)", "--d": "-12s" } as React.CSSProperties} />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 [mask-image:radial-gradient(ellipse_70%_70%_at_50%_50%,black,transparent)]"
          style={{ backgroundImage: "linear-gradient(rgb(255 255 255/0.06) 1px,transparent 1px),linear-gradient(90deg,rgb(255 255 255/0.06) 1px,transparent 1px)", backgroundSize: "48px 48px" }}
        />
        {/* Orbit rings */}
        <svg aria-hidden viewBox="0 0 600 600" className="pointer-events-none absolute top-1/2 left-1/2 w-[46rem] max-w-none -translate-x-1/2 -translate-y-1/2 opacity-50">
          <g className="mk-spin" style={{ "--dur": "60s", transformOrigin: "300px 300px" } as React.CSSProperties}>
            <circle cx="300" cy="300" r="220" fill="none" stroke="rgb(255 255 255/0.1)" strokeDasharray="2 8" />
            <circle cx="520" cy="300" r="4" fill="#c4b5fd" />
          </g>
          <g className="mk-spin" style={{ "--dur": "90s", transformOrigin: "300px 300px", animationDirection: "reverse" } as React.CSSProperties}>
            <circle cx="300" cy="300" r="290" fill="none" stroke="rgb(255 255 255/0.07)" />
            <circle cx="300" cy="10" r="3" fill="#f9a8d4" />
          </g>
        </svg>
        <div className="relative">
          <p className="inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-semibold tracking-[0.06em] text-violet-200 uppercase">
            <span className="size-1.5 rounded-full bg-violet-300 shadow-[0_0_10px_2px_rgb(196_181_253/0.7)]" /> Start in minutes
          </p>
          <h2 className="mx-auto mt-5 max-w-3xl text-[clamp(2rem,1.3rem+2.8vw,3.6rem)] leading-[1.05] font-semibold tracking-[-0.035em] text-balance text-white">{title}</h2>
          <p className="mx-auto mt-4 max-w-xl text-[15px] leading-relaxed text-white/70 sm:text-[17px]">{description}</p>
          <div className="mt-9 flex flex-col justify-center gap-3 sm:flex-row">
            {/* The global focus ring is primary, close to the panel colour, so use white here. */}
            <ButtonLink
              href="/sign-up"
              size="lg"
              variant="secondary"
              className="mk-shine mk-shine-idle rounded-full border-transparent bg-white px-6 text-[#1e1b4b] shadow-[0_10px_40px_-10px_rgb(255_255_255/0.5)] hover:bg-white/90 focus-visible:outline-white"
            >
              Start free trial <ArrowRight className="mk-arrow" />
            </ButtonLink>
            {secondary && (
              <ButtonLink
                href={secondary.href}
                size="lg"
                variant="ghost"
                className="rounded-full border border-white/20 bg-white/5 px-6 text-white backdrop-blur hover:bg-white/10 hover:text-white focus-visible:outline-white"
              >
                {secondary.label}
              </ButtonLink>
            )}
          </div>
          <ul className="mt-8 flex flex-wrap items-center justify-center gap-x-6 gap-y-2 text-[13px] text-white/60">
            {["14-day free trial", "No card required", "Cancel anytime"].map((t) => (
              <li key={t} className="flex items-center gap-1.5">
                <Check className="size-3.5 text-violet-300" /> {t}
              </li>
            ))}
          </ul>
        </div>
      </div>
    </Section>
  );
}

export function FaqList({ items }: { items: { q: string; a: React.ReactNode }[] }) {
  return <Accordion items={items} defaultOpen={null} />;
}

export function LegalNotice() {
  return (
    <p className="mb-8 rounded-lg border border-warning/25 bg-warning-soft px-4 py-3 text-sm text-warning">
      This is a template, not legal advice. Have it reviewed by qualified counsel before relying on it.
    </p>
  );
}
