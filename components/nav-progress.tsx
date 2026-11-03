"use client";

import * as React from "react";
import Link, { useLinkStatus } from "next/link";
import { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";

/**
 * Instant feedback for navigation: a thin progress bar at the top of the app while any
 * link click, filter change or tab switch is loading. Pages render on the server, so without
 * this a click can look like nothing happened.
 */
const Ctx = React.createContext<(delta: 1 | -1) => void>(() => {});

export function NavProgressProvider({ children }: { children: React.ReactNode }) {
  const [count, setCount] = React.useState(0);
  const report = React.useCallback((delta: 1 | -1) => setCount((c) => Math.max(0, c + delta)), []);
  const active = count > 0;
  return (
    <Ctx.Provider value={report}>
      <div aria-hidden className={cn("pointer-events-none fixed inset-x-0 top-0 z-[60] h-0.5 overflow-hidden transition-opacity duration-200", active ? "opacity-100" : "opacity-0")}>
        <div className={cn("h-full w-1/3 rounded-full bg-primary", active && "animate-[nav-progress_1.1s_ease-in-out_infinite]")} />
      </div>
      {children}
    </Ctx.Provider>
  );
}

/** Shows the progress bar while `pending` is true (for transitions that aren't a plain navigation, e.g. a server action). */
export function usePendingReporter(pending: boolean) {
  const report = React.useContext(Ctx);
  React.useEffect(() => {
    if (!pending) return;
    report(1);
    return () => report(-1);
  }, [pending, report]);
}

function LinkPendingReporter() {
  const { pending } = useLinkStatus();
  usePendingReporter(pending);
  return null;
}

/** Drop-in replacement for next/link that drives the progress bar while its navigation is pending. */
export function NavLink({ children, ...props }: React.ComponentProps<typeof Link>) {
  return (
    <Link {...props}>
      {children}
      <LinkPendingReporter />
    </Link>
  );
}

/** router.push wrapped in a transition that drives the progress bar (for selects and other non-link controls). */
export function useNavigate() {
  const router = useRouter();
  const [pending, startTransition] = React.useTransition();
  usePendingReporter(pending);
  const push = React.useCallback((href: string) => startTransition(() => router.push(href)), [router]);
  return { push, pending };
}
