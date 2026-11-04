"use client";

import * as React from "react";
import * as TabsPrimitive from "@radix-ui/react-tabs";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { cn } from "@/lib/utils";

export const Tabs = TabsPrimitive.Root;
export const TabsContent = TabsPrimitive.Content;

export function TabsList({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.List>) {
  return (
    <TabsPrimitive.List
      className={cn("inline-flex items-center gap-0.5 rounded-lg border border-border bg-subtle p-0.5", className)}
      {...props}
    />
  );
}

export function TabsTrigger({ className, ...props }: React.ComponentProps<typeof TabsPrimitive.Trigger>) {
  return (
    <TabsPrimitive.Trigger
      className={cn(
        "inline-flex h-[30px] items-center gap-1.5 rounded-md px-3 text-[13px] font-medium text-muted transition-colors hover:text-fg [&_svg]:size-3.5",
        "data-[state=active]:bg-surface data-[state=active]:text-fg data-[state=active]:shadow-[var(--shadow-card)]",
        className,
      )}
      {...props}
    />
  );
}

/**
 * Segmented control for non-Radix use (e.g. URL-driven view switches).
 * ARIA radio group: one Tab stop, Arrow keys / Home / End move and select.
 */
export function Segmented<T extends string>({
  value,
  options,
  onChange,
  className,
  label,
  "aria-labelledby": labelledBy,
  size = "md",
}: {
  value: T;
  options: { value: T; label: React.ReactNode }[];
  onChange: (value: T) => void;
  className?: string;
  /** Accessible name of the group, e.g. "Billing period". */
  label?: string;
  "aria-labelledby"?: string;
  /** "sm" (32px overall) for switches inside card headers; "md" (36px) matches toolbars. Both grow on phones. */
  size?: "md" | "sm";
}) {
  const refs = React.useRef<(HTMLButtonElement | null)[]>([]);
  const selected = options.findIndex((o) => o.value === value);
  const onKeyDown = (e: React.KeyboardEvent, i: number) => {
    const last = options.length - 1;
    const next =
      e.key === "ArrowRight" || e.key === "ArrowDown" ? (i === last ? 0 : i + 1)
      : e.key === "ArrowLeft" || e.key === "ArrowUp" ? (i === 0 ? last : i - 1)
      : e.key === "Home" ? 0
      : e.key === "End" ? last
      : null;
    if (next === null) return;
    e.preventDefault();
    refs.current[next]?.focus();
    onChange(options[next]!.value);
  };
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-labelledby={labelledBy}
      className={cn("inline-flex items-center gap-0.5 rounded-lg border border-border bg-subtle p-0.5", className)}
    >
      {options.map((o, i) => (
        <button
          key={o.value}
          ref={(el) => {
            refs.current[i] = el;
          }}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          // Roving tabindex; fall back to the first option so the group stays reachable when nothing matches.
          tabIndex={i === (selected === -1 ? 0 : selected) ? 0 : -1}
          onClick={() => onChange(o.value)}
          onKeyDown={(e) => onKeyDown(e, i)}
          className={cn(
            "inline-flex shrink-0 items-center gap-1.5 rounded-md font-medium whitespace-nowrap transition-colors [&_svg]:size-3.5",
            size === "sm" ? "h-8 px-3 text-xs sm:h-[26px] sm:px-2.5" : "h-[38px] px-3.5 text-sm sm:h-[30px] sm:px-3 sm:text-[13px]",
            value === o.value ? "bg-surface text-fg shadow-[var(--shadow-card)]" : "text-muted hover:text-fg",
          )}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Switch({ className, ...props }: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      className={cn(
        "relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full bg-border-strong transition-colors data-[state=checked]:bg-primary disabled:opacity-50",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb className="block size-4 translate-x-0.5 rounded-full bg-white shadow transition-transform data-[state=checked]:translate-x-[18px]" />
    </SwitchPrimitive.Root>
  );
}
