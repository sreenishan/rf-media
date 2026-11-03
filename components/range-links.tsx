"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { cn } from "@/lib/utils";

/** URL-driven date range switch (7/30/90 days). Keeps other query params. */
export function RangeLinks({ current, options = [7, 30, 90] }: { current: number; options?: number[] }) {
  const pathname = usePathname();
  const params = useSearchParams();
  return (
    <div role="group" aria-label="Date range" className="inline-flex items-center gap-0.5 rounded-lg border border-border bg-subtle p-0.5">
      {options.map((d) => {
        const next = new URLSearchParams(params.toString());
        next.set("range", String(d));
        return (
          <Link
            key={d}
            href={`${pathname}?${next.toString()}`}
            aria-current={d === current ? "true" : undefined}
            className={cn(
              "inline-flex h-7 items-center rounded-md px-3 text-[13px] font-medium transition-colors",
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
