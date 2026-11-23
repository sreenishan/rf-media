import Link from "next/link";
import { CalendarClock, CheckCheck, Info, ShieldAlert } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { stringList } from "@/lib/json";
import { composeCaption } from "@/lib/ai/review";
import { FORMAT_LABELS, type Format } from "@/lib/platforms";
import { formatInZone, localTimeTag, postZone, timeZoneLabelFor } from "@/lib/time";
import { relativeTime } from "@/lib/utils";
import { PageHeader, EmptyState, Notice } from "@/components/ui/misc";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PlatformIcon, StatusBadge } from "@/components/domain";
import { LocalTimeTag } from "@/components/local-time-tag";
import { ApprovalActions, CaptionPreview } from "./actions-client";

export const metadata = { title: "Approvals" };

export default async function ApprovalsPage() {
  const ctx = await requireWorkspace();
  const ws = ctx.workspace.id;
  const tz = ctx.workspace.timezone;
  const [pending, mine, recent] = await Promise.all([
    db.contentItem.findMany({
      where: { workspaceId: ws, status: "review" },
      include: { socialAccount: { select: { platform: true, displayName: true, timezone: true } } },
      orderBy: { updatedAt: "asc" },
    }),
    db.contentItem.findMany({
      where: { workspaceId: ws, createdById: ctx.user.id, status: { in: ["review", "draft"] }, OR: [{ status: "review" }, { rejectionReason: { not: null } }] },
      select: { id: true, title: true, hook: true, status: true, rejectionReason: true, updatedAt: true },
      orderBy: { updatedAt: "desc" },
      take: 10,
    }),
    db.contentActivity.findMany({
      where: { contentItem: { workspaceId: ws }, action: { in: ["approved", "rejected"] } },
      include: { contentItem: { select: { id: true, title: true, hook: true } } },
      orderBy: { createdAt: "desc" },
      take: 10,
    }),
  ]);
  const authorIds = [...new Set([...pending.map((p) => p.createdById), ...recent.map((r) => r.actorUserId).filter(Boolean) as string[]])];
  const users = await db.user.findMany({ where: { id: { in: authorIds } }, select: { id: true, name: true } });
  const name = (id: string | null) => users.find((u) => u.id === id)?.name ?? "Someone";
  const canApprove = ctx.can("content.approve");
  // Planned times show on the workspace's clock, named here; a post whose account is in another zone also shows its own local time.
  const planned = pending.flatMap((p) => (p.scheduledAt ? [p.scheduledAt] : []));

  return (
    <>
      <PageHeader
        title="Approvals"
        description={`${
          ctx.workspace.requireApproval
            ? "This workspace requires approval before posts can be scheduled."
            : "Approval is optional in this workspace. Turn it on in Team settings to require sign-off before scheduling."
        }${planned.length ? ` Times in ${timeZoneLabelFor(tz, planned)}.` : ""}`}
        eyebrow={<Badge tone={pending.length ? "warning" : "success"}>{pending.length} waiting</Badge>}
      />

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_340px]">
        <div className="space-y-4">
          {!canApprove && pending.length > 0 && (
            <Notice tone="info" icon={Info} className="mb-0">
              You can view posts waiting for approval, but your role can&apos;t approve them.
            </Notice>
          )}
          {pending.length === 0 ? (
            <Card>
              <EmptyState icon={CheckCheck} title="Nothing waiting for approval" description="When someone submits a post for review, it appears here with a preview and quick approve or request-changes actions." />
            </Card>
          ) : (
            pending.map((p) => {
              const flags = stringList(p.reviewFlags);
              const text = composeCaption({ hook: p.hook, caption: p.caption, cta: p.cta, hashtags: stringList(p.hashtags) });
              return (
                <Card key={p.id} className="p-5">
                  <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        {p.socialAccount && <PlatformIcon platform={p.socialAccount.platform} size="sm" />}
                        <Link href={`/app/studio/${p.id}`} className="truncate text-[15px] font-semibold hover:text-primary">
                          {p.title || p.hook || "Untitled post"}
                        </Link>
                        {p.aiAssisted && <Badge tone="primary">AI-assisted</Badge>}
                      </div>
                      <p className="mt-1 text-xs text-muted">
                        {name(p.createdById)} · submitted {relativeTime(p.updatedAt)} · {FORMAT_LABELS[p.format as Format] ?? p.format}
                        {p.socialAccount && ` · ${p.socialAccount.displayName}`}
                      </p>
                      {p.scheduledAt && (
                        <p className="mt-1 flex flex-wrap items-center gap-x-1.5 text-xs font-medium text-fg-2">
                          <CalendarClock className="size-3.5 text-muted" aria-hidden /> Planned for <span className="whitespace-nowrap">{formatInZone(p.scheduledAt, tz)}</span>
                          <LocalTimeTag tag={localTimeTag(p.scheduledAt, postZone(p.socialAccount, tz), tz)} className="font-normal text-muted" />
                        </p>
                      )}
                      <CaptionPreview text={text} href={`/app/studio/${p.id}`} />
                      {flags.length > 0 && (
                        <div className="mt-3 rounded-2xl border border-warning/25 bg-warning-soft px-3 py-2 text-xs text-fg-2">
                          <p className="mb-1 flex items-center gap-1.5 font-medium text-warning">
                            <ShieldAlert className="size-3.5" /> {flags.length} item{flags.length > 1 ? "s" : ""} to check
                          </p>
                          <ul className="list-disc space-y-0.5 pl-5">
                            {flags.map((f) => (
                              <li key={f}>{f}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                    {canApprove && <ApprovalActions id={p.id} />}
                  </div>
                </Card>
              );
            })
          )}
        </div>

        <div className="space-y-6">
          <Card>
            <div className="px-5 pt-4 pb-2">
              <h2 className="text-[15px] font-semibold">Your submissions</h2>
            </div>
            {mine.length === 0 ? (
              <p className="px-5 pb-5 text-sm text-muted">Nothing in review or sent back to you.</p>
            ) : (
              <ul className="divide-y divide-border">
                {mine.map((m) => (
                  <li key={m.id} className="px-5 py-3">
                    <Link href={`/app/studio/${m.id}`} className="flex items-center justify-between gap-2">
                      <span className="truncate text-sm font-medium hover:text-primary">{m.title || m.hook || "Untitled"}</span>
                      {m.status === "draft" ? <Badge tone="warning">Changes requested</Badge> : <StatusBadge status={m.status} />}
                    </Link>
                    {m.status === "draft" && m.rejectionReason && <p className="mt-1 line-clamp-2 text-xs text-muted">{m.rejectionReason}</p>}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <div className="px-5 pt-4 pb-2">
              <h2 className="text-[15px] font-semibold">Recent decisions</h2>
            </div>
            {recent.length === 0 ? (
              <p className="px-5 pb-5 text-sm text-muted">No approvals yet.</p>
            ) : (
              <ul className="divide-y divide-border">
                {recent.map((r) => (
                  <li key={r.id} className="px-5 py-3 text-[13px]">
                    <span className="font-medium">{name(r.actorUserId)}</span> {r.action === "approved" ? "approved" : "requested changes on"}{" "}
                    <Link href={`/app/studio/${r.contentItem.id}`} className="text-primary hover:underline">
                      {r.contentItem.title || r.contentItem.hook || "a post"}
                    </Link>
                    <span className="text-faint"> · {relativeTime(r.createdAt)}</span>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
