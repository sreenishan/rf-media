import Link from "next/link";
import { ScrollText } from "lucide-react";
import { db } from "@/lib/db";
import { formatInZone, localTimeTag, postZone } from "@/lib/time";
import { getPlatform } from "@/lib/platforms";
import { LOG_FILTERS, attemptOutcome, minutesLate, type LogFilter } from "@/lib/publish-log";
import { Card, CardHeader } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { EmptyState, Table, Td, Th } from "@/components/ui/misc";
import { PlatformIcon } from "@/components/domain";
import { LocalTimeTag } from "@/components/local-time-tag";
import { ParamSelect } from "@/components/param-select";
import { RetryButton } from "./retry";

/** Every publish attempt in the last 30 days: what was tried, when, and what the platform said. */
export async function PublishingLog({ workspaceId, timeZone, filter, canPublish, first = false }: { workspaceId: string; timeZone: string; filter: LogFilter; canPublish: boolean; first?: boolean }) {
  const since = new Date(Date.now() - 30 * 86400_000);
  const attempts = await db.publishAttempt.findMany({
    where: { contentItem: { workspaceId }, createdAt: { gte: since }, ...(filter !== "all" && { status: filter }) },
    include: { contentItem: { select: { id: true, title: true, hook: true, status: true, platformPostId: true, socialAccount: { select: { platform: true, displayName: true, timezone: true } } } } },
    orderBy: { createdAt: "desc" },
    take: 100,
  });
  // Retry is offered once per post: on its latest attempt, while the post is failed.
  const latest = new Set<string>();
  const retryable = new Set(attempts.filter((a) => a.contentItem.status === "failed" && !a.contentItem.platformPostId && !latest.has(a.contentItemId) && latest.add(a.contentItemId)).map((a) => a.id));

  return (
    <Card className={first ? "mb-6 overflow-hidden" : "mt-6 overflow-hidden"} id="log">
      <CardHeader
        title="Publishing log"
        description="Every attempt in the last 30 days: when it ran, what the platform said, and retries. Newest first, up to 100."
        action={<ParamSelect name="log" value={filter} label="Show" options={LOG_FILTERS.map((f) => ({ value: f.value, label: f.label }))} />}
      />
      {attempts.length === 0 ? (
        <EmptyState icon={ScrollText} title="No attempts yet" description="Each time a scheduled post is sent, a line appears here." className="border-t border-border py-8" />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>Ran at</Th>
              <Th className="max-sm:pr-5">Post</Th>
              <Th className="hidden lg:table-cell">Scheduled for</Th>
              <Th className="hidden sm:table-cell">Result</Th>
              <Th className="hidden md:table-cell">Details</Th>
            </tr>
          </thead>
          <tbody>
            {attempts.map((a) => {
              const out = attemptOutcome(a);
              const late = minutesLate(a);
              const acct = a.contentItem.socialAccount;
              return (
                <tr key={a.id}>
                  <Td className="whitespace-nowrap align-top text-xs">
                    {formatInZone(a.createdAt, timeZone)}
                    <span className="block text-muted">Attempt {a.attemptNumber}</span>
                  </Td>
                  <Td className="max-sm:pr-5 align-top sm:max-w-[280px]">
                    <Link href={`/app/studio/${a.contentItemId}`} className="block font-medium text-fg hover:text-primary sm:truncate">
                      {a.contentItem.title || a.contentItem.hook || "Untitled post"}
                    </Link>
                    {acct && (
                      <span className="mt-0.5 flex items-center gap-1.5 text-xs text-muted">
                        <PlatformIcon platform={acct.platform} size="sm" /> {getPlatform(acct.platform).name} · {acct.displayName}
                      </span>
                    )}
                    <span className="mt-1 block sm:hidden">
                      <Badge tone={out.tone}>{out.label}</Badge>
                    </span>
                  </Td>
                  <Td className="hidden whitespace-nowrap align-top text-xs lg:table-cell">
                    {a.scheduledFor ? formatInZone(a.scheduledFor, timeZone) : "—"}
                    {/* The post's own local time: a missed post's details name its time in that zone. */}
                    {a.scheduledFor && <LocalTimeTag tag={localTimeTag(a.scheduledFor, postZone(acct, timeZone), timeZone)} className="flex text-muted" />}
                    {late !== null && <span className="block text-warning">Ran {late} min late</span>}
                  </Td>
                  <Td className="hidden align-top sm:table-cell">
                    <Badge tone={out.tone}>{out.label}</Badge>
                  </Td>
                  <Td className="hidden align-top text-xs md:table-cell md:max-w-[320px]">
                    {a.error && <span className={a.status === "missed" ? "block text-warning" : "block text-danger"}>{a.error}</span>}
                    {a.retryAt && <span className="block text-muted">Next try {formatInZone(a.retryAt, timeZone)}</span>}
                    {a.url && (
                      <a href={a.url} target="_blank" rel="noreferrer" className="text-primary hover:underline">
                        View on {acct ? getPlatform(acct.platform).name : "the platform"}
                      </a>
                    )}
                    {!a.error && !a.url && !a.retryAt && <span className="text-muted">—</span>}
                    {canPublish && retryable.has(a.id) && (
                      <span className="mt-2 block">
                        <RetryButton id={a.contentItemId} />
                      </span>
                    )}
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </Table>
      )}
    </Card>
  );
}
