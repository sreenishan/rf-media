import * as React from "react";
import { FlaskConical, Database } from "lucide-react";
import { cn, relativeTime, formatDateTime } from "@/lib/utils";
import { getPlatform } from "@/lib/platforms";
import { statusMeta } from "@/lib/content";
import { Badge } from "@/components/ui/badge";
import { Tooltip } from "@/components/ui/tooltip";
import { Notice } from "@/components/ui/misc";

/** Platform monogram. Brand logos are not bundled; colours identify platforms at a glance. */
export function PlatformIcon({ platform, size = "md", className }: { platform: string; size?: "sm" | "md" | "lg"; className?: string }) {
  const p = getPlatform(platform);
  const dims = { sm: "size-5 text-[9px] rounded-[5px]", md: "size-7 text-[11px] rounded-md", lg: "size-9 text-xs rounded-lg" }[size];
  return (
    <span
      className={cn("inline-flex shrink-0 items-center justify-center font-bold text-white", dims, className)}
      style={{ backgroundColor: p.color }}
      title={p.name}
      role="img"
      aria-label={p.name}
    >
      {p.monogram}
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  const meta = statusMeta(status);
  return (
    <Tooltip content={meta.description}>
      <span>
        <Badge tone={meta.tone} dot>
          {meta.label}
        </Badge>
      </span>
    </Tooltip>
  );
}

export function DemoBadge({ className }: { className?: string }) {
  return (
    <Tooltip content="Sample data generated for development and staging. It is not from a real connected account.">
      <span>
        <Badge tone="warning" className={className}>
          <FlaskConical className="size-3" />
          Demo data
        </Badge>
      </span>
    </Tooltip>
  );
}

/** Banner shown above any screen whose numbers include demo data. */
export function DemoNotice({ children, className }: { children?: React.ReactNode; className?: string }) {
  return (
    <Notice tone="warning" icon={FlaskConical} title="Demo data." className={className}>
      {children ?? "Numbers on this page come from a sample account, not real results. Connect an account to see your own data."}
    </Notice>
  );
}

/** "Source · last synced · sample size" line, required wherever metrics are shown. */
export function DataSource({
  source,
  syncedAt,
  sample,
  className,
}: {
  source: string;
  syncedAt?: Date | string | null;
  sample?: string;
  className?: string;
}) {
  return (
    <p className={cn("flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted", className)}>
      <Database className="size-3.5 text-faint" />
      <span>Source: {source}</span>
      {syncedAt !== undefined && (
        <>
          <span className="text-faint">·</span>
          <span title={syncedAt ? formatDateTime(syncedAt) : undefined}>Last synced {relativeTime(syncedAt)}</span>
        </>
      )}
      {sample && (
        <>
          <span className="text-faint">·</span>
          <span>{sample}</span>
        </>
      )}
    </p>
  );
}

export function ConfidenceBadge({ level }: { level: string }) {
  const tone = level === "high" ? "success" : level === "medium" ? "info" : "neutral";
  return (
    <Tooltip content="How strongly the available data supports this. Low confidence means a small sample or limited data — treat it as a hypothesis to test.">
      <span className="inline-flex">
        <Badge tone={tone}>{level[0]!.toUpperCase() + level.slice(1)} confidence</Badge>
      </span>
    </Tooltip>
  );
}

export function PriorityBadge({ level }: { level: string }) {
  const tone = level === "high" ? "danger" : level === "medium" ? "warning" : "neutral";
  return <Badge tone={tone}>{level[0]!.toUpperCase() + level.slice(1)} priority</Badge>;
}

export function EffortBadge({ level }: { level: string }) {
  return <Badge tone="neutral">{level.charAt(0).toUpperCase() + level.slice(1)} effort</Badge>;
}
