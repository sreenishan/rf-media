/**
 * Hashtag insights from the account's own posts: which hashtags appear on posts that do better or
 * worse than average. No platform gives small apps "trending" hashtag data, so nothing here is
 * about trends. A hashtag riding on good posts doesn't prove it caused the result.
 */
import { aggregateEngagementRate, sum, type PostMetrics } from "@/lib/analytics/metrics";

export type HashtagPost = PostMetrics & { caption: string };
export type HashtagStat = { tag: string; uses: number; engagementRate: number | null; avgReach: number; lift: number | null };
export type HashtagResult = {
  status: "ok" | "insufficient";
  overall: number | null;
  postsWithTags: number;
  totalPosts: number;
  /** Hashtags used at least MIN_USES times, best engagement first. */
  tags: HashtagStat[];
  /** Hashtags used fewer times than MIN_USES (not compared). */
  rareCount: number;
};

export const MIN_USES = 3;
export const MIN_TAGGED_POSTS = 5;

/**
 * Lower-cased, de-duplicated hashtags in a caption. Letters in any script with their combining marks
 * (needed for Tamil, Hindi and other Indic scripts), numbers and _. A # inside a word isn't a hashtag.
 */
export function extractHashtags(caption: string): string[] {
  const found = caption.match(/(?<![\p{L}\p{M}\p{N}_])#[\p{L}\p{M}\p{N}_]+/gu) ?? [];
  return [...new Set(found.map((t) => t.slice(1).toLowerCase()))];
}

export function hashtagPerformance(posts: HashtagPost[]): HashtagResult {
  const overall = aggregateEngagementRate(posts);
  const groups = new Map<string, HashtagPost[]>();
  let postsWithTags = 0;
  for (const p of posts) {
    const tags = extractHashtags(p.caption);
    if (tags.length) postsWithTags++;
    for (const t of tags) groups.set(t, [...(groups.get(t) ?? []), p]);
  }
  const all = [...groups.entries()].map(([tag, items]) => {
    const er = aggregateEngagementRate(items);
    return { tag, uses: items.length, engagementRate: er, avgReach: sum(items, (i) => i.reach) / items.length, lift: er !== null && overall ? er / overall : null };
  });
  const tags = all.filter((t) => t.uses >= MIN_USES).sort((a, b) => (b.engagementRate ?? -1) - (a.engagementRate ?? -1));
  return {
    status: postsWithTags >= MIN_TAGGED_POSTS && tags.length > 0 ? "ok" : "insufficient",
    overall,
    postsWithTags,
    totalPosts: posts.length,
    tags,
    rareCount: all.length - tags.length,
  };
}

/** Hashtags worth reusing: used enough and at least 10% above the account's engagement rate. */
export function strongHashtags(result: HashtagResult, limit = 5): HashtagStat[] {
  return result.tags.filter((t) => t.lift !== null && t.lift >= 1.1).slice(0, limit);
}
