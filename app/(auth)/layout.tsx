import { CheckCircle2 } from "lucide-react";
import { Logo } from "@/components/logo";
import { ThemeToggle } from "@/components/theme";
import { BRAND } from "@/lib/brand";

const points = [
  "Audit your accounts and see what's working, with the evidence behind it",
  "Plan a week of on-brand content in minutes, then edit everything",
  "Schedule through official platform integrations, with approvals",
  "Track clicks, leads and revenue from your posts",
];

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh lg:grid-cols-[1fr_520px] xl:grid-cols-[1fr_600px]">
      <div className="flex flex-col px-4 py-6 sm:px-8">
        <div className="flex items-center justify-between gap-4">
          <Logo />
          <ThemeToggle />
        </div>
        <main className="flex flex-1 items-start justify-center py-10 sm:items-center">
          <div className="w-full max-w-[380px]">{children}</div>
        </main>
        <p className="text-center text-xs text-muted">
          © {new Date().getFullYear()} {BRAND.name}. We never ask for your social media passwords.
        </p>
      </div>
      <aside className="relative hidden overflow-hidden bg-[linear-gradient(150deg,#1e1b4b_0%,#3730a3_45%,#6d28d9_100%)] text-white lg:flex lg:flex-col lg:justify-center lg:px-12 xl:px-16">
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 [background-image:radial-gradient(circle_at_1px_1px,rgb(255_255_255/0.09)_1px,transparent_0)] [background-size:22px_22px] [mask-image:radial-gradient(ellipse_80%_70%_at_70%_30%,black,transparent)]"
        />
        <div aria-hidden className="pointer-events-none absolute -top-32 -right-32 size-[420px] rounded-full bg-violet-400/25 blur-3xl" />
        <div aria-hidden className="pointer-events-none absolute -bottom-40 -left-24 size-[380px] rounded-full bg-indigo-400/20 blur-3xl" />
        <div className="relative">
          <p className="inline-flex items-center rounded-full bg-white/10 px-3 py-1 text-xs font-medium text-indigo-100 ring-1 ring-white/15">{BRAND.tagline}</p>
          <h2 className="mt-5 max-w-md text-[22px] leading-snug font-semibold tracking-tight text-balance">{BRAND.statement}</h2>

          {/* Illustrative only: labelled as a sample, not a customer result. */}
          <figure className="mt-8 max-w-sm rounded-2xl bg-white/[0.08] p-4 ring-1 ring-white/15 backdrop-blur-sm" aria-label="Sample dashboard card">
            <div className="flex items-center justify-between text-xs text-indigo-100/80">
              <span>Best time to post</span>
              <span className="rounded-full bg-white/10 px-2 py-0.5 text-[10px] font-medium tracking-wide uppercase">Sample</span>
            </div>
            <p className="mt-2 text-lg font-semibold">Thursday, 7–9 pm</p>
            <div aria-hidden className="mt-3 flex h-10 items-end gap-1">
              {[30, 45, 38, 60, 52, 88, 70, 48, 40, 35, 55, 42].map((h, i) => (
                <span key={i} className={i === 5 ? "flex-1 rounded-sm bg-white" : "flex-1 rounded-sm bg-white/25"} style={{ height: `${h}%` }} />
              ))}
            </div>
            <figcaption className="mt-2.5 text-[11px] text-indigo-100/70">Based on your own posts · confidence shown with every insight</figcaption>
          </figure>

          <ul className="mt-8 space-y-3.5">
            {points.map((p) => (
              <li key={p} className="flex gap-3 text-sm text-pretty text-indigo-50/90">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-violet-200" />
                {p}
              </li>
            ))}
          </ul>
          <p className="mt-10 text-xs text-pretty text-indigo-100/75">
            Authentic growth only. No fake followers, no engagement bots, no guaranteed-virality claims.
          </p>
        </div>
      </aside>
    </div>
  );
}
