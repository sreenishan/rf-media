import Link from "next/link";
import { CheckCircle2, Clock, Send, XCircle, BellRing, FlaskConical } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { formatInZone, timeZoneLabel } from "@/lib/time";
import { FORMAT_LABELS, type Format } from "@/lib/platforms";
import { relativeTime } from "@/lib/utils";
import { PageHeader, EmptyState, Table, Td, Th, Stat } from "@/components/ui/misc";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { PlatformIcon, StatusBadge } from "@/components/domain";
import { RetryButton } from "./retry";

export const metadata = { title: "Publishing" };

export default async function PublishingPage({ searchParams }: { searchParams: Promise<{ status?: string }> }) {
  const ctx = await requireWorkspace();
  const sp = await searchParams;
  const ws = ctx.workspace.id;
  const tz = ctx.workspace.timezone;
  const since = new Date(Date.now() - 30 * 86400_000);
  const [queue, failed, history, counts] = await Promise.all([
    db.contentItem.findMany({
      where: { workspaceId: ws, status: { in: ["scheduled", "publishing"] } },
      include: { socialAccount: { select: { platform: true, displayName: true, isDemo: true } } },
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
      include: { socialAccount: { select: { platform: true, displayName: true } } },
      orderBy: { publishedAt: "desc" },
      take: 30,
    }),
    db.publishAttempt.groupBy({ by: ["status"], where: { contentItem: { workspaceId: ws }, createdAt: { gte: since } }, _count: true }),
  ]);
  const count = (s: string) => counts.find((c) => c.status === s)?._count ?? 0;
  const attempts = count("succeeded") + count("failed");
  const successRate = attempts ? Math.round((count("succeeded") / attempts) * 100) : null;
  const canPublish = ctx.can("content.publish");

  return (
    <>
      <PageHeader
        title="Publishing"
        description={`Your queue and publishing history. Posts are only marked published when the platform confirms it. Times in ${timeZoneLabel(tz)}.`}
      />

      <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="In queue" value={queue.length} icon={Clock} />
        <Stat label="Needs attention" value={failed.length} icon={XCircle} hint={failed.length ? "Failed posts below" : "No failures"} />
        <Stat label="Published (30d)" value={count("succeeded")} icon={CheckCircle2} />
        <Stat label="Success rate (30d)" value={successRate === null ? "—" : `${successRate}%`} tip="Successful attempts ÷ all direct-publish attempts in the last 30 days. Reminders aren't counted." icon={Send} />
      </div>

      {failed.length > 0 && (
        <Card className="mb-6 border-danger/25">
          <CardHeader title="Failed" description="These posts didn't publish. Fix the cause, then retry — retries never create duplicates." />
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
                {canPublish && <RetryButton id={f.id} />}
              </li>
            ))}
          </ul>
        </Card>
      )}

      <Card className="mb-6 overflow-hidden">
        <CardHeader title="Queue" description="Scheduled posts, in order." />
        {queue.length === 0 ? (
          <EmptyState icon={Clock} title="Nothing scheduled" description="Schedule posts from the AI studio or calendar." className="border-t border-border py-8" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Post</Th>
                <Th>Account</Th>
                <Th>Scheduled</Th>
                <Th>Method</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {queue.map((q) => (
                <tr key={q.id}>
                  <Td className="max-w-[300px]">
                    <Link href={`/app/studio/${q.id}`} className="block truncate font-medium text-fg hover:text-primary">
                      {q.title || q.hook || "Untitled post"}
                    </Link>
                    <span className="text-xs text-muted">{FORMAT_LABELS[q.format as Format] ?? q.format}</span>
                  </Td>
                  <Td>{q.socialAccount && <span className="flex items-center gap-2 whitespace-nowrap"><PlatformIcon platform={q.socialAccount.platform} size="sm" />{q.socialAccount.displayName}</span>}</Td>
                  <Td className="whitespace-nowrap">
                    {q.scheduledAt && formatInZone(q.scheduledAt, tz)}
                    <span className="block text-xs text-muted">{q.scheduledAt && relativeTime(q.scheduledAt)}</span>
                  </Td>
                  <Td>
                    {q.socialAccount?.isDemo ? (
                      <Badge tone="warning"><FlaskConical className="size-3" /> Simulated</Badge>
                    ) : q.publishMode === "reminder" ? (
                      <Badge tone="info"><BellRing className="size-3" /> Reminder</Badge>
                    ) : (
                      <Badge tone="primary">Direct</Badge>
                    )}
                  </Td>
                  <Td>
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
          <EmptyState icon={CheckCircle2} title="No posts published yet" className="border-t border-border py-8" />
        ) : (
          <Table>
            <thead>
              <tr>
                <Th>Post</Th>
                <Th>Account</Th>
                <Th>Published</Th>
                <Th>Confirmation</Th>
              </tr>
            </thead>
            <tbody>
              {history.map((h) => (
                <tr key={h.id}>
                  <Td className="max-w-[300px]">
                    <Link href={`/app/studio/${h.id}`} className="block truncate font-medium text-fg hover:text-primary">
                      {h.title || h.hook || "Untitled post"}
                    </Link>
                  </Td>
                  <Td>{h.socialAccount && <span className="flex items-center gap-2 whitespace-nowrap"><PlatformIcon platform={h.socialAccount.platform} size="sm" />{h.socialAccount.displayName}</span>}</Td>
                  <Td className="whitespace-nowrap">{h.publishedAt && formatInZone(h.publishedAt, tz)}</Td>
                  <Td className="text-xs">
                    {h.platformPostId?.startsWith("demo_") ? (
                      <Badge tone="warning">Simulated (demo)</Badge>
                    ) : h.publishMode === "reminder" ? (
                      <span className="text-muted">Marked manually{h.publishedUrl && <> · <a href={h.publishedUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">View</a></>}</span>
                    ) : (
                      <span className="text-muted">
                        Platform ID <code className="font-mono">{h.platformPostId?.slice(0, 18)}</code>
                        {h.publishedUrl && <> · <a href={h.publishedUrl} target="_blank" rel="noreferrer" className="text-primary hover:underline">View</a></>}
                      </span>
                    )}
                  </Td>
                </tr>
              ))}
            </tbody>
          </Table>
        )}
      </Card>
    </>
  );
}
