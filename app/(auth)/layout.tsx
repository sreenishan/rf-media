import { CheckCircle2 } from "lucide-react";
import { Logo } from "@/components/logo";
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
        <Logo />
        <main className="flex flex-1 items-start justify-center py-10 sm:items-center">
          <div className="w-full max-w-[380px]">{children}</div>
        </main>
        <p className="text-center text-xs text-muted">
          © {new Date().getFullYear()} {BRAND.name}. We never ask for your social media passwords.
        </p>
      </div>
      <aside className="relative hidden overflow-hidden border-l border-border bg-surface lg:flex lg:flex-col lg:justify-center lg:px-12">
        <div className="pointer-events-none absolute -top-40 -right-40 size-[480px] rounded-full bg-primary/[0.07] blur-3xl" />
        <div className="relative">
          <p className="text-sm font-medium text-primary">{BRAND.tagline}</p>
          <h2 className="mt-3 max-w-md text-xl font-semibold leading-snug tracking-tight text-balance text-fg">{BRAND.statement}</h2>
          <ul className="mt-8 space-y-3.5">
            {points.map((p) => (
              <li key={p} className="flex gap-3 text-sm text-pretty text-fg-2">
                <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-primary" />
                {p}
              </li>
            ))}
          </ul>
          <p className="mt-10 text-xs text-pretty text-muted">
            Authentic growth only. No fake followers, no engagement bots, no guaranteed-virality claims.
          </p>
        </div>
      </aside>
    </div>
  );
}
