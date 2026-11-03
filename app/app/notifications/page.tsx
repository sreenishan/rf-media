import Link from "next/link";
import { Bell } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { formatDateTime, relativeTime, cn } from "@/lib/utils";
import { PageHeader, EmptyState } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { MarkAllRead, MarkRead } from "./client";

export const metadata = { title: "Notifications" };

const TYPE_LABELS: Record<string, string> = {
  approval: "Approval",
  publishing: "Publishing",
  account: "Account",
  report: "Report",
  usage: "Usage",
  billing: "Billing",
  team: "Team",
  approval_requested: "Approval",
  approved: "Approval",
  rejected: "Approval",
  published: "Publishing",
  publish_failed: "Publishing",
  publish_reminder: "Publishing",
  account_reconnect: "Account",
};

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
      <div className="mb-4 flex gap-1" role="tablist" aria-label="Filter notifications">
        {[
          { key: "all", label: "All", href: "/app/notifications" },
          { key: "unread", label: `Unread${unread ? ` (${unread})` : ""}`, href: "/app/notifications?filter=unread" },
        ].map((t) => {
          const active = (t.key === "unread") === unreadOnly;
          return (
            <Link
              key={t.key}
              href={t.href}
              role="tab"
              aria-selected={active}
              className={cn("rounded-md px-3 py-1.5 text-[13px] font-medium", active ? "bg-surface text-fg shadow-[var(--shadow-card)] ring-1 ring-border" : "text-muted hover:text-fg")}
            >
              {t.label}
            </Link>
          );
        })}
      </div>
      <Card>
        {items.length === 0 ? (
          <EmptyState icon={Bell} title={unreadOnly ? "No unread notifications" : "No notifications yet"} description="We'll let you know when posts publish or fail, approvals are needed, or an account needs reconnecting." />
        ) : (
          <ul className="divide-y divide-border">
            {items.map((n) => (
              <li key={n.id} className={cn("flex gap-4 px-5 py-4", !n.readAt && "bg-primary-soft/30")}>
                <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", n.readAt ? "bg-transparent" : "bg-primary")} aria-hidden />
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="text-sm font-medium text-fg">{n.title}</p>
                    <Badge>{TYPE_LABELS[n.type] ?? n.type}</Badge>
                  </div>
                  {n.body && <p className="mt-1 text-sm text-muted">{n.body}</p>}
                  <p className="mt-1.5 text-xs text-faint" title={formatDateTime(n.createdAt, ctx.workspace.timezone)}>
                    {relativeTime(n.createdAt)}
                  </p>
                </div>
                <div className="flex shrink-0 items-start gap-2">
                  {n.link && (
                    <Link href={n.link} className="text-[13px] font-medium text-primary hover:underline">
                      View
                    </Link>
                  )}
                  {!n.readAt && <MarkRead id={n.id} />}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}
