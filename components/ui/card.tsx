import * as React from "react";
import { cn } from "@/lib/utils";
import { InfoTip } from "@/components/ui/tooltip";

/** Pastel clay tints for cards that should stand out (stat tiles, highlights). */
export const CARD_TONES = {
  surface: "bg-surface",
  lavender: "bg-clay-lavender",
  pink: "bg-clay-pink",
  peach: "bg-clay-peach",
  lemon: "bg-clay-lemon",
  mint: "bg-clay-mint",
  sky: "bg-clay-sky",
} as const;
export type CardTone = keyof typeof CARD_TONES;

export function Card({ className, tone = "surface", ...props }: React.HTMLAttributes<HTMLDivElement> & { tone?: CardTone }) {
  // Clay: a soft, rounded, lifted surface. min-w-0: as a grid/flex item a card must never stretch its track past the viewport.
  return <div className={cn("min-w-0 rounded-[26px] clay", CARD_TONES[tone], className)} {...props} />;
}

export function CardHeader({
  title,
  description,
  action,
  tip,
  className,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  action?: React.ReactNode;
  tip?: string;
  className?: string;
}) {
  return (
    // Wide actions (toolbars) drop to their own row instead of crushing the title.
    <div className={cn("flex flex-wrap items-start justify-between gap-x-4 gap-y-3 px-5 pt-4 pb-3", className)}>
      <div className="min-w-0 grow basis-48">
        <div className="flex items-center gap-1.5">
          <h2 className="text-[15px] font-semibold text-fg">{title}</h2>
          {tip && <InfoTip>{tip}</InfoTip>}
        </div>
        {description && <p className="mt-0.5 text-[13px] text-muted">{description}</p>}
      </div>
      {action && <div className="flex max-w-full min-w-0 flex-wrap items-center gap-2">{action}</div>}
    </div>
  );
}

export function CardBody({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("px-5 pb-5", className)} {...props} />;
}

export function CardFooter({ className, ...props }: React.HTMLAttributes<HTMLDivElement>) {
  return <div className={cn("flex items-center justify-end gap-2 border-t border-border/70 px-5 py-3", className)} {...props} />;
}
