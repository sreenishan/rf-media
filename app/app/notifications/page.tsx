import Link from "next/link";
import type { ComponentType } from "react";
import {
  AlertTriangle, Bell, BellRing, CheckCheck, CheckCircle2, CreditCard, FileText, Gauge, MessageSquareWarning, Plug, Repeat2, Send, TrendingDown, Users,
} from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { formatDateTime, relativeTime, cn } from "@/lib/utils";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { MarkAllRead, MarkRead } from "./client";

export const metadata = { title: "Notifications" };

type TypeMeta = { label: string; icon: ComponentType<{ className?: string }>; chip: string; cta: string };

// Presentation only. Colour is reserved for rows that need attention; the icon,
// title and category label carry the meaning on their own. Literal class strings
// so Tailwind generates them.
const NEUTRAL = "bg-subtle text-muted";
const TYPE_META: Record<string, TypeMeta> = {
  approval_requested: { label: "Approval", icon: CheckCheck, chip: "bg-primary-soft text-primary", cta: "Review" },
  approved: { label: "Approval", icon: CheckCircle2, chip: NEUTRAL, cta: "Open post" },
  rejected: { label: "Approval", icon: MessageSquareWarning, chip: "bg-warning-soft text-warning", cta: "Open post" },
  published: { label: "Publishing", icon: Send, chip: NEUTRAL, cta: "Open post" },
  publish_reminder: { label: "Publishing", icon: BellRing, chip: "bg-primary-soft text-primary", cta: "Open post" },
  publish_failed: { label: "Publishing", icon: AlertTriangle, chip: "bg-danger-soft text-danger", cta: "View failed posts" },
  publish_missed: { label: "Publishing", icon: AlertTriangle, chip: "bg-warning-soft text-warning", cta: "See which posts" },
  account_reconnect: { label: "Account", icon: Plug, chip: "bg-warning-soft text-warning", cta: "Reconnect" },
  billing: { label: "Billing", icon: CreditCard, chip: NEUTRAL, cta: "View billing" },
  team: { label: "Team", icon: Users, chip: NEUTRAL, cta: "View team" },
  usage: { label: "Usage", icon: Gauge, chip: NEUTRAL, cta: "View" },
  report: { label: "Report", icon: FileText, chip: NEUTRAL, cta: "View" },
  campaign_alert: { label: "Campaign", icon: TrendingDown, chip: "bg-warning-soft text-warning", cta: "Open campaign" },
  recurring_post: { label: "Recurring", icon: Repeat2, chip: "bg-primary-soft text-primary", cta: "Review draft" },
  // Legacy types.
  approval: { label: "Approval", icon: Bell, chip: NEUTRAL, cta: "View" },
  publishing: { label: "Publishing", icon: Bell, chip: NEUTRAL, cta: "View" },
  account: { label: "Account", icon: Bell, chip: NEUTRAL, cta: "View" },
};

function metaFor(type: string): TypeMeta {
  return TYPE_META[type] ?? { label: type, icon: Bell, chip: NEUTRAL, cta: "View" };
}

export default async function NotificationsPage({ searchParams }: { searchParams: Promise<{ filter?: string }> }) {
  const ctx = await requireWorkspace("view");
  const { filter } = await searchParams;
  const unreadOnly = filter === "unread";
  const [items, unread] = await Promise.all([
    db.notification.findMany({
      where: { userId: ctx.user.id, workspaceId: ctx.workspace.id, ...(unreadOnly && { readAt: null }) },
      orderBy: { createdAt: "desc" },
      take: 100,
    }),
    db.notification.count({ where: { userId: ctx.user.id, workspaceId: ctx.workspace.id, readAt: null } }),
  ]);

  return (
    <>
      <PageHeader
        title="Notifications"
        description="Approvals, publishing results, account connection issues, usage and billing updates."
        actions={unread > 0 ? <MarkAllRead /> : null}
      />
      <div className="mb-4">
        <div role="group" aria-label="Filter notifications" className="inline-flex items-center gap-0.5 rounded-2xl border border-border bg-subtle p-0.5">
          {[
            { key: "all", label: "All", href: "/app/notifications" },
            { key: "unread", label: "Unread", href: "/app/notifications?filter=unread" },
          ].map((t) => {
            const active = (t.key === "unread") === unreadOnly;
            return (
              <Link
                key={t.key}
                href={t.href}
                aria-current={active ? "true" : undefined}
                className={cn(
                  "inline-flex h-[30px] items-center gap-1.5 rounded-md px-3 text-[13px] font-medium transition-colors",
                  active ? "bg-surface text-fg shadow-[var(--shadow-card)]" : "text-muted hover:text-fg",
                )}
              >
                {t.label}
                {t.key === "unread" && unread > 0 && (
                  <>
                    {" "}
                    <span className="min-w-5 rounded-full bg-primary-soft px-1.5 text-center text-[11px] leading-5 font-semibold text-primary tabular">{unread}</span>
                  </>
                )}
              </Link>
            );
          })}
        </div>
      </div>
      <Card>
        {items.length === 0 ? (
          <EmptyState
            icon={Bell}
            title={unreadOnly ? "You're all caught up" : "No notifications yet"}
            description="We'll let you know when posts publish or fail, approvals are needed, or an account needs reconnecting."
            action={
              unreadOnly ? (
                <ButtonLink href="/app/notifications" variant="secondary" size="sm">
                  View all notifications
                </ButtonLink>
              ) : undefined
            }
          />
        ) : (
          <ul className="divide-y divide-border">
            {items.map((n) => {
              const meta = metaFor(n.type);
              return (
                <li key={n.id} className={cn("flex gap-3 px-4 py-4 sm:px-5", !n.readAt && "bg-primary-soft/30")}>
                  <span className={cn("mt-3 size-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-primary")} aria-hidden />
                  <span className={cn("flex size-8 shrink-0 items-center justify-center rounded-lg", meta.chip)} aria-hidden>
                    <meta.icon className="size-4" />
                  </span>
                  {/* Actions sit under the text on phones and to the right from sm up. */}
                  <div className="flex min-w-0 flex-1 flex-col gap-2.5 sm:flex-row sm:gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <p className="text-sm font-medium break-words text-fg">{n.title}</p>
                        <Badge>{meta.label}</Badge>
                      </div>
                      {n.body && <p className="mt-1 text-sm break-words text-muted">{n.body}</p>}
                      <p className="mt-1.5 text-xs text-faint" title={formatDateTime(n.createdAt, ctx.workspace.timezone)}>
                        {relativeTime(n.createdAt)}
                      </p>
                    </div>
                    {(n.link || !n.readAt) && (
                      <div className="flex shrink-0 items-center gap-4 sm:items-start sm:pt-0.5">
                        {n.link && (
                          <ButtonLink href={n.link} variant="link" size="sm">
                            {meta.cta}
                          </ButtonLink>
                        )}
                        {!n.readAt && <MarkRead id={n.id} />}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </Card>
    </>
  );
}
