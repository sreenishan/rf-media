import Link from "next/link";
import { CheckCircle2, Clock, Send, XCircle, BellRing, WandSparkles, CalendarDays } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { formatInZone, localTimeTag, postZone, timeZoneLabelFor } from "@/lib/time";
import { FORMAT_LABELS, type Format } from "@/lib/platforms";
import { relativeTime } from "@/lib/utils";
import { PageHeader, EmptyState, Table, Td, Th, Stat } from "@/components/ui/misc";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { ButtonLink } from "@/components/ui/button";
import { InfoTip } from "@/components/ui/tooltip";
import { PlatformIcon, StatusBadge} from "@/components/domain";
import { LocalTimeTag } from "@/components/local-time-tag";
import { MarkPublishedButton, RetryButton } from "./retry";
import { PublishingLog } from "./log";
import { parseLogFilter } from "@/lib/publish-log";

export const metadata = { title: "Post status" };

export default async function PublishingPage({ searchParams }: { searchParams: Promise<{ status?: string; log?: string }> }) {
  const ctx = await requireWorkspace();
  const sp = await searchParams;
  const ws = ctx.workspace.id;
  const tz = ctx.workspace.timezone;
  const since = new Date(Date.now() - 30 * 86400_000);
  const [queue, failed, history, counts] = await Promise.all([
    db.contentItem.findMany({
      where: { workspaceId: ws, status: { in: ["scheduled", "publishing"] } },
      include: { socialAccount: { select: { platform: true, displayName: true, isDemo: true, timezone: true } } },
      orderBy: { scheduledAt: "asc" },
      take: 50,
    }),
    db.contentItem.findMany({
      where: { workspaceId: ws, status: "failed" },
      include: { socialAccount: { select: { platform: true, displayName: true } }, publishAttempts: { orderBy: { createdAt: "desc" }, take: 1 } },
      orderBy: { updatedAt: "desc" },
    }),
    db.contentItem.findMany({
      where: { workspaceId: ws, status: "published" },
      include: { socialAccount: { select: { platform: true, displayName: true, timezone: true } } },
      orderBy: { publishedAt: "desc" },
      take: 30,
    }),
    db.publishAttempt.groupBy({ by: ["status"], where: { contentItem: { workspaceId: ws }, createdAt: { gte: since } }, _count: true }),
  ]);
  const count = (s: string) => counts.find((c) => c.status === s)?._count ?? 0;
  const attempts = count("succeeded") + count("failed");
  const successRate = attempts ? Math.round((count("succeeded") / attempts) * 100) : null;
  const canPublish = ctx.can("content.publish");
  const logFilter = parseLogFilter(sp.log);
  const canCreate = ctx.can("content.create");
  // Times show on the workspace's clock; a post whose account is in another zone also shows its own local time.
  const tag = (at: Date | null, account: { timezone: string | null } | null) => (at ? localTimeTag(at, postZone(account, tz), tz) : null);
  const shownTimes = [...queue.map((q) => q.scheduledAt), ...history.map((h) => h.publishedAt)].filter((d): d is Date => !!d);

  const methodBadge = (q: (typeof queue)[number]) =>
    q.publishMode === "reminder" ? (
      <Badge tone="info"><BellRing className="size-3" /> Reminder</Badge>
    ) : (
      <Badge tone="primary">Direct</Badge>
    );
  const confirmation = (h: (typeof history)[number]) =>
    h.publishMode === "reminder" ? (
      <span className="text-muted">Marked manually{h.publishedUrl && <> · <a href={h.publishedUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">View</a></>}</span>
    ) : (
      <span className="text-muted">
        Platform ID <code className="font-mono">{h.platformPostId?.slice(0, 18)}</code>
        {h.publishedUrl && <> · <a href={h.publishedUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">View</a></>}
      </span>
    );

  return (
    <>
      <PageHeader
        title="Post status"
        description={`Your queue and publishing history. Posts are only marked published when the platform confirms it. Times in ${timeZoneLabelFor(tz, shownTimes)}.`}
      />


      {/* Arriving from a "missed their time" notification: those posts first, where the page opens. */}
      {logFilter === "missed" && <PublishingLog workspaceId={ws} timeZone={tz} filter={logFilter} canPublish={canPublish} first />}
      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="In queue" value={queue.length} icon={Clock} />
        <Stat label="Needs attention" value={failed.length} icon={XCircle} hint={failed.length ? "Failed posts below" : "No failures"} />
        <Stat label="Published" value={count("succeeded")} icon={CheckCircle2} hint="Last 30 days" />
        <Stat label="Success rate" hint="Last 30 days" value={successRate === null ? "—" : `${successRate}%`} tip="Successful attempts ÷ all direct-publish attempts in the last 30 days. Reminders aren't counted." icon={Send} />
      </div>

      {failed.length > 0 && (
        <Card className="mb-6 border-danger/25">
          <CardHeader
            title="Failed"
            description="These posts weren't confirmed as published. Fix the cause, then retry. If a post is on the platform after all, mark it as published instead. Where the platform allows, a retry checks first whether the post already went out."
          />
          <ul className="divide-y divide-border border-t border-border">
            {failed.map((f) => (
              <li key={f.id} className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center">
                <div className="flex min-w-0 flex-1 items-start gap-3">
                  {f.socialAccount && <PlatformIcon platform={f.socialAccount.platform} size="md" />}
                  <div className="min-w-0">
                    <Link href={`/app/studio/${f.id}`} className="block truncate text-sm font-medium hover:text-primary">
                      {f.title || f.hook || "Untitled post"}
                    </Link>
                    <p className="mt-0.5 text-xs text-danger">{f.lastError ?? "The platform did not confirm publication."}</p>
                    <p className="mt-0.5 text-xs text-muted">Last attempt {relativeTime(f.publishAttempts[0]?.createdAt ?? f.updatedAt)}</p>
                  </div>
                </div>
                {canPublish && (
                  <div className="flex shrink-0 gap-2">
                    <MarkPublishedButton id={f.id} />
                    <RetryButton id={f.id} />
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="mb-6 overflow-hidden">
        <CardHeader title="Queue" description="Scheduled posts, in order." />
        {queue.length === 0 ? (
          <EmptyState
            icon={Clock}
            title="Nothing scheduled"
            description="Create a post, then schedule it from the post or the calendar."
            className="border-t border-border py-8"
            action={
              <>
                {canCreate && (
                  <ButtonLink href="/app/studio" size="sm">
                    <WandSparkles /> Create post
                  </ButtonLink>
                )}
                <ButtonLink href="/app/calendar" variant="secondary" size="sm">
                  <CalendarDays /> Open calendar
                </ButtonLink>
              </>
            }
          />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th className="max-sm:pr-5">Post</Th>
                <Th className="hidden md:table-cell">Account</Th>
                <Th className="hidden sm:table-cell">Scheduled</Th>
                <Th className="hidden sm:table-cell">
                  <span className="inline-flex items-center gap-1">
                    Method
                    <InfoTip>
                      Direct: sent through the platform&apos;s official API at the scheduled time. If that platform or format can&apos;t be published directly, you&apos;ll get a reminder instead. Reminder: a reminder was sent. Post it yourself, then mark it published. Simulated: demo account, nothing is sent to a platform.
                    </InfoTip>
                  </span>
                </Th>
                <Th className="hidden sm:table-cell">Status</Th>
              </tr>
            </thead>
            <tbody>
              {queue.map((q) => (
                <tr key={q.id}>
                  <Td className="max-sm:pr-5 sm:max-w-[300px]">
                    <Link href={`/app/studio/${q.id}`} className="block font-medium text-fg hover:text-primary max-sm:line-clamp-2 sm:truncate">
                      {q.title || q.hook || "Untitled post"}
                    </Link>
                    <span className="text-xs text-muted">{FORMAT_LABELS[q.format as Format] ?? q.format}</span>
                    {/* Narrow screens: the hidden columns move under the title so method and time stay visible. */}
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted md:hidden">
                      {q.socialAccount && (
                        <span className="flex min-w-0 items-center gap-1.5">
                          <PlatformIcon platform={q.socialAccount.platform} size="sm" />
                          <span className="max-w-[12rem] truncate">{q.socialAccount.displayName}</span>
                        </span>
                      )}
                      {q.scheduledAt && (
                        <span className="whitespace-nowrap sm:hidden">
                          {formatInZone(q.scheduledAt, tz)} · {relativeTime(q.scheduledAt)}
                        </span>
                      )}
                      <LocalTimeTag tag={tag(q.scheduledAt, q.socialAccount)} className="sm:hidden" />
                      <span className="sm:hidden">{methodBadge(q)}</span>
                      <span className="sm:hidden">
                        <StatusBadge status={q.status} />
                      </span>
                    </div>
                  </Td>
                  <Td className="hidden md:table-cell">{q.socialAccount && <span className="flex items-center gap-2 whitespace-nowrap"><PlatformIcon platform={q.socialAccount.platform} size="sm" />{q.socialAccount.displayName}</span>}</Td>
                  <Td className="hidden whitespace-nowrap sm:table-cell">
                    {q.scheduledAt && formatInZone(q.scheduledAt, tz)}
                    <LocalTimeTag tag={tag(q.scheduledAt, q.socialAccount)} className="flex text-xs text-muted" />
                    <span className="block text-xs text-muted">{q.scheduledAt && relativeTime(q.scheduledAt)}</span>
                  </Td>
                  <Td className="hidden sm:table-cell">{methodBadge(q)}</Td>
                  <Td className="hidden sm:table-cell">
                    <StatusBadge status={q.status} />
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      <Card className="overflow-hidden">
        <CardHeader title="History" description="Most recent 30 published posts." />
        {history.length === 0 ? (
          <EmptyState icon={CheckCircle2} title="No posts published yet" description="Published posts appear here with their confirmation." className="border-t border-border py-8" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th className="max-sm:pr-5">Post</Th>
                <Th className="hidden md:table-cell">Account</Th>
                <Th className="hidden sm:table-cell">Published</Th>
                <Th className="hidden sm:table-cell">Confirmation</Th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <Td className="max-sm:pr-5 sm:max-w-[300px]">
                    <Link href={`/app/studio/${h.id}`} className="block font-medium text-fg hover:text-primary max-sm:line-clamp-2 sm:truncate">
                      {h.title || h.hook || "Untitled post"}
                    </Link>
                    <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted md:hidden">
                      {h.socialAccount && (
                        <span className="flex min-w-0 items-center gap-1.5">
                          <PlatformIcon platform={h.socialAccount.platform} size="sm" />
                          <span className="max-w-[12rem] truncate">{h.socialAccount.displayName}</span>
                        </span>
                      )}
                      {h.publishedAt && <span className="whitespace-nowrap sm:hidden">{formatInZone(h.publishedAt, tz)}</span>}
                      <LocalTimeTag tag={tag(h.publishedAt, h.socialAccount)} className="sm:hidden" />
                      <span className="sm:hidden">{confirmation(h)}</span>
                    </div>
                  </Td>
                  <Td className="hidden md:table-cell">{h.socialAccount && <span className="flex items-center gap-2 whitespace-nowrap"><PlatformIcon platform={h.socialAccount.platform} size="sm" />{h.socialAccount.displayName}</span>}</Td>
                  <Td className="hidden whitespace-nowrap sm:table-cell">
                    {h.publishedAt && formatInZone(h.publishedAt, tz)}
                    <LocalTimeTag tag={tag(h.publishedAt, h.socialAccount)} className="flex text-xs text-muted" />
                  </Td>
                  <Td className="hidden text-xs sm:table-cell">{confirmation(h)}</Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>

      {logFilter !== "missed" && <PublishingLog workspaceId={ws} timeZone={tz} filter={logFilter} canPublish={canPublish} />}
    </>
  );
}
