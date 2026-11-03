"use client";

import * as React from "react";
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { Info } from "lucide-react";
import { cn } from "@/lib/utils";

export const TooltipProvider = TooltipPrimitive.Provider;

export function Tooltip({
  content,
  children,
  side = "top",
}: {
  content: React.ReactNode;
  children: React.ReactNode;
  side?: "top" | "right" | "bottom" | "left";
}) {
  return (
    <TooltipPrimitive.Root delayDuration={200}>
      <TooltipPrimitive.Trigger asChild>{children}</TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side={side}
          sideOffset={6}
          className="z-50 max-w-xs rounded-md bg-zinc-900 px-2.5 py-1.5 text-xs leading-relaxed text-white shadow-[var(--shadow-pop)] animate-fade-in"
        >
          {content}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}

/**
 * Small "i" icon that explains an unfamiliar concept.
 * Opens on hover/focus like any tooltip, and also toggles on click/tap so touch users can read it.
 * Closes on Escape, an outside tap, or pointer/focus leaving.
 */
export function InfoTip({ children, className }: { children: React.ReactNode; className?: string }) {
  const [open, setOpen] = React.useState(false);
  const trigger = React.useRef<HTMLButtonElement>(null);
  const wasOpenAtDown = React.useRef<boolean | null>(null);
  return (
    <TooltipPrimitive.Root delayDuration={200} open={open} onOpenChange={setOpen}>
      <TooltipPrimitive.Trigger asChild>
        <button
          ref={trigger}
          type="button"
          aria-label="More information"
          onPointerDown={() => {
            // Runs before Radix's pointerdown close, so it records the state the user actually saw.
            // Not prevented, so Radix still tracks the pointer press (avoids open-on-focus flicker).
            wasOpenAtDown.current = open;
          }}
          onClick={(e) => {
            // preventDefault stops Radix's own close-on-click so the tap can toggle.
            // A pointer tap toggles from the pre-pointerdown state; keyboard Enter/Space falls back to a plain toggle.
            e.preventDefault();
            const was = wasOpenAtDown.current;
            wasOpenAtDown.current = null;
            setOpen(was === null ? (o) => !o : !was);
          }}
          className={cn("inline-flex rounded-sm text-faint hover:text-muted focus-visible:text-muted", className)}
        >
          <Info className="size-3.5" />
        </button>
      </TooltipPrimitive.Trigger>
      <TooltipPrimitive.Portal>
        <TooltipPrimitive.Content
          side="top"
          sideOffset={6}
          // A tap on the trigger itself is handled by its onClick toggle, not as an outside press.
          onPointerDownOutside={(e) => {
            if (trigger.current?.contains(e.target as Node)) e.preventDefault();
          }}
          className="z-50 max-w-xs rounded-md bg-zinc-900 px-2.5 py-1.5 text-xs leading-relaxed text-white shadow-[var(--shadow-pop)] animate-fade-in"
        >
          {children}
        </TooltipPrimitive.Content>
      </TooltipPrimitive.Portal>
    </TooltipPrimitive.Root>
  );
}
