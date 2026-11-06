"use client";

import * as React from "react";
import { Plus } from "lucide-react";
import { cn } from "@/lib/utils";

/** FAQ accordion: one item open at a time, height animated with CSS grid rows (no measuring). */
export function Accordion({ items, defaultOpen = 0, className }: { items: { q: string; a: React.ReactNode }[]; defaultOpen?: number | null; className?: string }) {
  const [open, setOpen] = React.useState<number | null>(defaultOpen);
  const id = React.useId();
  return (
    <div className={cn("divide-y divide-[var(--mk-line)] overflow-hidden rounded-2xl border border-[var(--mk-line)] bg-[var(--mk-panel)] shadow-[var(--mk-shadow-card)] backdrop-blur-sm", className)}>
      {items.map((item, i) => {
        const isOpen = open === i;
        return (
          <div key={item.q} className={cn("transition-colors duration-300", isOpen && "bg-[var(--mk-line)]/40")}>
            <h3>
              <button
                type="button"
                id={`${id}-q${i}`}
                aria-expanded={isOpen}
                aria-controls={`${id}-a${i}`}
                onClick={() => setOpen(isOpen ? null : i)}
                className="group flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-[15px] font-medium text-fg transition-colors hover:text-[var(--mk-accent)] sm:px-6 sm:py-5"
              >
                {item.q}
                <span
                  aria-hidden
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-full border border-[var(--mk-line-strong)] text-muted transition-all duration-500 ease-[cubic-bezier(0.16,1,0.3,1)]",
                    isOpen && "rotate-[135deg] border-transparent bg-brand text-white",
                  )}
                >
                  <Plus className="size-4" />
                </span>
              </button>
            </h3>
            <div id={`${id}-a${i}`} role="region" aria-labelledby={`${id}-q${i}`} className="mk-acc-panel" data-open={isOpen} inert={!isOpen}>
              <div>
                <div className="px-5 pb-5 text-sm leading-relaxed text-muted sm:px-6 sm:text-[15px]">{item.a}</div>
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
