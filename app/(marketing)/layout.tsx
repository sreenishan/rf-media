import Link from "next/link";
import { ArrowUpRight, ShieldCheck } from "lucide-react";
import { SiteHeader } from "@/components/marketing/site-header";
import { MOTION_SCRIPT, MotionScope } from "@/components/marketing/motion-scope";
import { Logo } from "@/components/logo";
import { BRAND } from "@/lib/brand";
import "./marketing.css";

const columns = [
  {
    title: "Product",
    links: [
      { href: "/features", label: "Features" },
      { href: "/pricing", label: "Pricing" },
      { href: "/demo", label: "Sample report" },
      { href: "/use-cases", label: "Use cases" },
    ],
  },
  {
    title: "Company",
    links: [
      { href: "/faq", label: "FAQ" },
      { href: "/contact", label: "Contact & support" },
      { href: "/sign-in", label: "Sign in" },
      { href: "/sign-up", label: "Start free trial" },
    ],
  },
  {
    title: "Legal",
    links: [
      { href: "/privacy", label: "Privacy policy" },
      { href: "/terms", label: "Terms of service" },
      { href: "/data-disclosures", label: "Data disclosures" },
    ],
  },
];

export default function MarketingLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="mk flex min-h-dvh flex-col bg-bg">
      {/* Before anything paints: allow scroll-reveal styles (skipped for reduced motion). */}
      <script dangerouslySetInnerHTML={{ __html: MOTION_SCRIPT }} />
      <MotionScope />
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[60] focus:rounded-lg focus:bg-surface focus:px-3 focus:py-2 focus:text-sm focus:font-medium focus:shadow-[var(--shadow-pop)]"
      >
        Skip to content
      </a>
      <SiteHeader />
      <main id="main" className="flex-1">
        {children}
      </main>
      <SiteFooter />
    </div>
  );
}

function SiteFooter() {
  return (
    <footer className="relative overflow-hidden border-t border-[var(--mk-line)]" data-live>
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-0 h-px bg-[linear-gradient(90deg,transparent,var(--mk-accent),transparent)] opacity-40" />
      <div aria-hidden className="mk-blob -bottom-64 left-1/2 h-[30rem] w-[60rem] -translate-x-1/2 opacity-60" style={{ "--c": "var(--mk-glow-indigo)" } as React.CSSProperties} />
      <div className="mk-container relative grid gap-12 py-16 md:grid-cols-[1.5fr_1fr_1fr_1fr] md:py-20">
        <div data-reveal>
          <Logo />
          <p className="mt-5 max-w-xs text-sm leading-relaxed text-muted">{BRAND.statement}</p>
          <p className="mt-6 flex max-w-xs items-start gap-2.5 rounded-xl border border-[var(--mk-line)] bg-[var(--mk-glass)] p-3 text-xs leading-relaxed text-muted">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-success" />
            Authentic growth only: no fake followers, engagement bots or guaranteed-results promises. Official platform APIs only.
          </p>
        </div>
        {columns.map((col, i) => (
          <nav key={col.title} aria-label={col.title} data-reveal style={{ "--d": `${(i + 1) * 80}ms` } as React.CSSProperties}>
            <p className="text-[13px] font-semibold tracking-wide text-fg">{col.title}</p>
            <ul className="mt-4 space-y-2.5">
              {col.links.map((l) => (
                <li key={l.href}>
                  <Link href={l.href} className="group inline-flex items-center gap-1 text-sm text-muted transition-colors hover:text-fg">
                    {l.label}
                    <ArrowUpRight className="size-3 -translate-x-1 opacity-0 transition-all duration-300 group-hover:translate-x-0 group-hover:opacity-100" aria-hidden />
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        ))}
      </div>
      {/* Oversized wordmark fading into the page edge. */}
      <div aria-hidden className="mk-container relative select-none">
        <p className="bg-[linear-gradient(180deg,var(--mk-line-strong),transparent_85%)] bg-clip-text text-center text-[clamp(4rem,17vw,15rem)] leading-[0.8] font-semibold tracking-[-0.06em] text-transparent">
          {BRAND.name}
        </p>
      </div>
      <div className="relative border-t border-[var(--mk-line)]">
        <div className="mk-container flex flex-col gap-2 py-6 text-xs text-muted sm:flex-row sm:items-center sm:justify-between">
          <p>
            © {new Date().getFullYear()} {BRAND.name}. All rights reserved.
          </p>
          <p>Platform names are trademarks of their respective owners. {BRAND.name} is not affiliated with them.</p>
        </div>
      </div>
    </footer>
  );
}
