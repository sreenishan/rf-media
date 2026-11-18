"use client";

import { NavLink as Link } from "@/components/nav-progress";
import { usePathname, useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";

/** URL-driven date range switch (7/30/90 days). Keeps other query params. Use size="sm" inside card headers. */
export function RangeLinks({ current, options = [7, 30, 90], size = "md" }: { current: number; options?: number[]; size?: "md" | "sm" }) {
  const pathname = usePathname();
  const params = useSearchParams();
  return (
    <div role="group" aria-label="Date range" className="inline-flex items-center gap-0.5 rounded-2xl border border-border bg-subtle p-0.5">
      {options.map((d) => {
        const next = new URLSearchParams(params.toString());
        next.set("range", String(d));
        return (
          <Link
            key={d}
            href={`${pathname}?${next.toString()}`}
            aria-current={d === current ? "true" : undefined}
            className={cn(
              "inline-flex items-center rounded-md font-medium whitespace-nowrap transition-colors",
              size === "sm" ? "h-8 px-3 text-xs sm:h-[26px] sm:px-2.5" : "h-[38px] px-3.5 text-sm sm:h-[30px] sm:px-3 sm:text-[13px]",
              d === current ? "bg-surface text-fg shadow-[var(--shadow-card)]" : "text-muted hover:text-fg",
            )}
          >
            {d}d
          </Link>
        );
      })}
    </div>
  );
}
