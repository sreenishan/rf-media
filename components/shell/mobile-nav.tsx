"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, ChartLine, LayoutDashboard, Menu as MenuIcon, Plus, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** Open state of the full navigation drawer, shared by the top bar (which renders it) and the tab bar's "More". */
const MobileNavContext = React.createContext<{ open: boolean; setOpen: (open: boolean) => void } | null>(null);

export function MobileNavProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = React.useState(false);
  const value = React.useMemo(() => ({ open, setOpen }), [open]);
  return <MobileNavContext.Provider value={value}>{children}</MobileNavContext.Provider>;
}

export function useMobileNav() {
  const ctx = React.useContext(MobileNavContext);
  if (!ctx) throw new Error("useMobileNav must be used inside MobileNavProvider");
  return ctx;
}

const TABS: { href: string; label: string; icon: LucideIcon; match: (path: string) => boolean }[] = [
  { href: "/app", label: "Home", icon: LayoutDashboard, match: (p) => p === "/app" },
  { href: "/app/calendar", label: "Calendar", icon: CalendarDays, match: (p) => p.startsWith("/app/calendar") },
  { href: "/app/analytics", label: "Results", icon: ChartLine, match: (p) => p.startsWith("/app/analytics") },
];

/**
 * Bottom tab bar for phones and tablets (below lg): the most frequent destinations within thumb reach,
 * a raised Create button in the middle, and "More" for the full navigation drawer.
 */
export function MobileTabBar({ attention, failed }: { attention: number; failed: number }) {
  const pathname = usePathname();
  const { open, setOpen } = useMobileNav();
  const createActive = (pathname.startsWith("/app/studio") && !pathname.startsWith("/app/studio/plan")) || pathname.startsWith("/app/create");
  const coveredByTabs = TABS.some((t) => t.match(pathname)) || createActive;

  const tab = (t: (typeof TABS)[number]) => {
    const active = t.match(pathname);
    return (
      <Link
        key={t.href}
        href={t.href}
        aria-current={active ? "page" : undefined}
        className={cn("flex flex-1 flex-col items-center justify-center gap-1 text-[11px] font-medium", active ? "text-primary" : "text-muted")}
      >
        <t.icon className={cn("size-[22px]", active && "stroke-[2.25]")} aria-hidden />
        {t.label}
      </Link>
    );
  };

  return (
    <nav
      aria-label="Quick navigation"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-border bg-surface/90 pb-[env(safe-area-inset-bottom)] backdrop-blur-lg lg:hidden print:hidden"
    >
      <div className="mx-auto flex h-16 max-w-xl items-stretch px-2">
        {tab(TABS[0]!)}
        {tab(TABS[1]!)}
        <div className="flex flex-1 items-start justify-center">
          <Link
            href="/app/create"
            aria-label="Create: caption, photo or video"
            aria-current={createActive ? "page" : undefined}
            className="-mt-4 flex size-14 items-center justify-center rounded-2xl bg-brand bg-brand-gradient text-white shadow-[var(--shadow-primary)] ring-4 ring-bg transition-transform active:scale-95"
          >
            <Plus className="size-6 stroke-[2.5]" aria-hidden />
          </Link>
        </div>
        {tab(TABS[2]!)}
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          aria-expanded={open}
          aria-label={attention > 0 ? `More, ${attention} ${attention === 1 ? "item needs" : "items need"} attention` : "More"}
          className={cn(
            "relative flex flex-1 flex-col items-center justify-center gap-1 text-[11px] font-medium",
            !coveredByTabs ? "text-primary" : "text-muted",
          )}
        >
          <span className="relative">
            <MenuIcon className="size-[22px]" aria-hidden />
            {attention > 0 && <span className={cn("absolute -top-0.5 -right-1 size-2.5 rounded-full ring-2 ring-surface", failed > 0 ? "bg-danger" : "bg-primary")} aria-hidden />}
          </span>
          <span aria-hidden>More</span>
        </button>
      </div>
    </nav>
  );
}
