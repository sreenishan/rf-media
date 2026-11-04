import { Hash } from "lucide-react";
import { MIN_TAGGED_POSTS, MIN_USES, type HashtagResult } from "@/lib/analytics/hashtags";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { EmptyState } from "@/components/ui/misc";
import { formatNumber, formatPercent, cn } from "@/lib/utils";

/** Analytics card: hashtags on this period's posts, compared with the overall engagement rate. */
export function HashtagInsightsCard({ result }: { result: HashtagResult }) {
  return (
    <Card className="mb-6">
      <CardHeader
        title="Hashtags"
        description={`Engagement rate of posts using each hashtag (used ${MIN_USES}+ times), compared with your overall rate.`}
        tip="Hashtags that appear on above-average posts are worth reusing, but they don't prove the hashtag caused the result. No platform shares trending-hashtag data with apps like this one."
      />
      <CardBody>
        {result.status === "insufficient" ? (
          <EmptyState
            icon={Hash}
            title="Not enough hashtag data yet"
            description={`${result.postsWithTags} of ${result.totalPosts} posts in this period use hashtags. Comparisons start at ${MIN_TAGGED_POSTS} posts with hashtags and ${MIN_USES} uses of a hashtag.`}
            className="py-6"
          />
        ) : (
          <>
            <ul className="divide-y divide-border">
              {result.tags.slice(0, 10).map((t) => {
                const tone = t.lift === null ? "" : t.lift >= 1.1 ? "text-success" : t.lift <= 0.9 ? "text-danger" : "text-fg-2";
                const vs = t.lift === null ? "—" : t.lift >= 1.1 ? "Above average" : t.lift <= 0.9 ? "Below average" : "About average";
                return (
                  <li key={t.tag} className="flex items-center justify-between gap-3 py-2 text-sm">
                    <span className="min-w-0 truncate font-medium text-fg">#{t.tag}</span>
                    <span className="flex shrink-0 items-center gap-3 text-xs sm:gap-5">
                      <span className="text-muted tabular">{t.uses} posts</span>
                      <span className="hidden text-muted tabular sm:inline">{formatNumber(Math.round(t.avgReach))} avg reach</span>
                      <span className="w-12 text-right font-medium text-fg tabular">{formatPercent(t.engagementRate)}</span>
                      <span className={cn("w-24 text-right", tone)}>{vs}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 text-xs text-muted">
              Overall {formatPercent(result.overall)} across {result.totalPosts} posts · {result.postsWithTags} used hashtags
              {result.rareCount > 0 && ` · ${result.rareCount} hashtag${result.rareCount === 1 ? "" : "s"} used fewer than ${MIN_USES} times not shown`}
            </p>
          </>
        )}
      </CardBody>
    </Card>
  );
}
