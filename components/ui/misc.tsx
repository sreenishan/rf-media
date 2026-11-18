import * as React from "react";
import { cn, initials } from "@/lib/utils";
import { AlertTriangle, CheckCircle2, Info, OctagonAlert } from "lucide-react";
import { InfoTip } from "@/components/ui/tooltip";

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: string;
  description?: React.ReactNode;
  actions?: React.ReactNode;
  eyebrow?: React.ReactNode;
}) {
  return (
    // Actions sit beside the title when there's room and wrap below it otherwise, so a wide toolbar
    // never squeezes the title into a narrow column (e.g. a 1024px window with the sidebar open).
    <div className="mb-7 flex flex-wrap items-end justify-between gap-x-6 gap-y-4">
      <div className="min-w-0 grow basis-80">
        {eyebrow && <div className="mb-2">{eyebrow}</div>}
        <h1 className="text-[24px] leading-tight font-extrabold tracking-[-0.01em] break-words text-fg sm:text-[30px]">{title}</h1>
        {description && <p className="mt-1.5 max-w-2xl text-[14px] leading-relaxed text-muted">{description}</p>}
      </div>
      {actions && <div className="flex max-w-full flex-wrap items-center gap-2">{actions}</div>}
    </div>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  description,
  action,
  className,
}: {
  icon?: React.ComponentType<{ className?: string }>;
  title: string;
  description?: React.ReactNode;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("flex flex-col items-center justify-center px-6 py-12 text-center", className)}>
      {Icon && (
        <div className="relative mb-4">
          <div className="absolute inset-0 -m-3 rounded-full bg-primary/5 blur-md" aria-hidden />
          <div className="relative flex size-14 items-center justify-center rounded-[20px] bg-clay-lavender text-primary clay">
            <Icon className="size-5" />
          </div>
        </div>
      )}
      <h3 className="text-base font-extrabold text-fg">{title}</h3>
      {description && <p className="mt-1 max-w-sm text-sm text-muted">{description}</p>}
      {action && <div className="mt-5 flex flex-wrap justify-center gap-2">{action}</div>}
    </div>
  );
}

const NOTICE_TONES = {
  info: { chip: "bg-info-soft text-info", icon: Info },
  success: { chip: "bg-success-soft text-success", icon: CheckCircle2 },
  warning: { chip: "bg-warning-soft text-warning", icon: AlertTriangle },
  danger: { chip: "bg-danger-soft text-danger", icon: OctagonAlert },
  neutral: { chip: "bg-subtle text-muted", icon: Info },
} as const;

export type NoticeTone = keyof typeof NOTICE_TONES;

/**
 * Inline notice: a white card with a small tinted icon chip (never a loud coloured banner).
 * `title` is a short bold lead-in rendered inline before the text ("Demo data. Numbers on…").
 * `compact` drops the shadow and bottom margin for use inside dialogs and cards.
 */
export function Notice({
  tone = "info",
  icon,
  title,
  children,
  action,
  role,
  compact,
  className,
}: {
  tone?: NoticeTone;
  icon?: React.ComponentType<{ className?: string }>;
  title?: React.ReactNode;
  children?: React.ReactNode;
  action?: React.ReactNode;
  role?: "status" | "alert" | "note";
  compact?: boolean;
  className?: string;
}) {
  const t = NOTICE_TONES[tone];
  const Icon = icon ?? t.icon;
  return (
    <div
      role={role}
      className={cn(
        "flex items-start gap-3 text-[13px]",
        compact
          ? "rounded-2xl bg-subtle px-3 py-2 clay-inset"
          : "mb-6 rounded-[22px] bg-surface px-4 py-3 clay",
        className,
      )}
    >
      <span className={cn("flex size-7 shrink-0 items-center justify-center rounded-xl clay-sm", t.chip)} aria-hidden>
        <Icon className="size-3.5" />
      </span>
      <div className="flex min-w-0 flex-1 flex-wrap items-start justify-between gap-x-4 gap-y-2">
        <p className="min-w-0 flex-1 basis-60 pt-0.5 leading-relaxed text-fg-2">
          {title && <span className="font-medium text-fg">{title}</span>}
          {title && children ? " " : null}
          {children}
        </p>
        {action && <div className="flex shrink-0 flex-wrap items-center gap-2">{action}</div>}
      </div>
    </div>
  );
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cn("animate-pulse rounded-md bg-hover", className)} />;
}

/** Each stat tile gets a pastel clay tint, picked from its label so a tile keeps its colour. */
const STAT_TONES = ["bg-clay-lavender", "bg-clay-pink", "bg-clay-sky", "bg-clay-mint", "bg-clay-peach", "bg-clay-lemon"];
function toneIndex(label: string): number {
  let h = 0;
  for (const ch of label) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return h % STAT_TONES.length;
}

export function Stat({
  label,
  value,
  hint,
  tip,
  delta,
  icon: Icon,
}: {
  label: string;
  value: React.ReactNode;
  hint?: React.ReactNode;
  tip?: string;
  /**
   * Change vs the previous period. `unit` defaults to "%"; use "pts" for percentage-point
   * changes (e.g. engagement rate). `label` is shown in the hint slot when no `hint` is passed.
   */
  delta?: { value: number; unit?: "%" | "pts" | " pts"; label?: string } | null;
  icon?: React.ComponentType<{ className?: string }>;
}) {
  const hasDelta = delta && Number.isFinite(delta.value);
  const note = hint ?? delta?.label;
  return (
    <div className={cn("group min-w-0 rounded-[24px] p-4 clay", STAT_TONES[toneIndex(label)])}>
      <div className="flex items-center gap-2">
        {Icon && (
          <span className="hidden size-8 shrink-0 items-center justify-center rounded-xl bg-surface text-primary clay-sm sm:flex">
            <Icon className="size-3.5" />
          </span>
        )}
        <span className="min-w-0 text-[13px] leading-snug font-medium text-muted max-sm:line-clamp-2 sm:truncate" title={label}>
          {label}
        </span>
        {tip && <InfoTip className="shrink-0">{tip}</InfoTip>}
      </div>
      <div className="mt-3 text-[24px] leading-none font-extrabold tracking-[-0.01em] text-fg tabular sm:text-[28px]">{value}</div>
      {/* Wraps instead of truncating: hints carry data-source and comparison caveats. */}
      <div className="mt-2.5 flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted">
        {hasDelta && (
          <span
            className={cn(
              "inline-flex shrink-0 items-center rounded-md px-1.5 py-0.5 font-medium tabular",
              delta.value > 0 ? "bg-success-soft text-success" : delta.value < 0 ? "bg-danger-soft text-danger" : "bg-subtle text-muted",
            )}
          >
            {delta.value !== 0 && (
              <>
                <span aria-hidden>{delta.value > 0 ? "↑" : "↓"}&nbsp;</span>
                <span className="sr-only">{delta.value > 0 ? "Up " : "Down "}</span>
              </>
            )}
            {Math.abs(delta.value).toFixed(1)}
            {delta.unit && delta.unit !== "%" ? " pts" : "%"}
          </span>
        )}
        {note && <span className="min-w-0 leading-snug">{note}</span>}
      </div>
    </div>
  );
}

export function Avatar({ name, className }: { name: string; className?: string }) {
  return (
    <span
      className={cn(
        "inline-flex size-8 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary",
        className,
      )}
      aria-hidden
    >
      {initials(name) || "?"}
    </span>
  );
}

export function Table({ className, ...props }: React.TableHTMLAttributes<HTMLTableElement>) {
  return (
    <div className="overflow-x-auto scrollbar-thin">
      <table className={cn("w-full text-sm", className)} {...props} />
    </div>
  );
}

export function Th({ className, ...props }: React.ThHTMLAttributes<HTMLTableCellElement>) {
  return (
    <th
      className={cn(
        "border-b border-border/70 bg-subtle/60 px-4 py-2.5 text-left text-xs font-bold whitespace-nowrap text-muted first:pl-5 last:pr-5",
        className,
      )}
      {...props}
    />
  );
}

export function Td({ className, ...props }: React.TdHTMLAttributes<HTMLTableCellElement>) {
  return <td className={cn("border-b border-border/60 px-4 py-3 align-middle text-fg-2 first:pl-5 last:pr-5", className)} {...props} />;
}

export function Progress({
  value,
  className,
  tone = "primary",
  label,
  valueText,
}: {
  value: number;
  className?: string;
  tone?: "primary" | "warning" | "danger" | "success";
  /** Accessible name, e.g. "AI generations used". */
  label?: string;
  /** Spoken value instead of the bare percentage, e.g. "1 of 500 AI generations". */
  valueText?: string;
}) {
  const color = { primary: "bg-brand-gradient", warning: "bg-warning", danger: "bg-danger", success: "bg-success" }[tone];
  return (
    <div
      className={cn("h-2.5 w-full overflow-hidden rounded-full bg-subtle clay-inset", className)}
      role="progressbar"
      aria-label={label}
      aria-valuetext={valueText}
      aria-valuenow={Math.round(value)}
      aria-valuemin={0}
      aria-valuemax={100}
    >
      <div className={cn("h-full rounded-full transition-all", color)} style={{ width: `${Math.max(0, Math.min(100, value))}%` }} />
    </div>
  );
}

export function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="rounded-md bg-surface px-1.5 py-0.5 font-sans text-[11px] font-bold text-muted clay-sm">{children}</kbd>;
}
