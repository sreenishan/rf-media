/**
 * Content score: a 0–100 checklist of practices for a draft, computed live in the editor.
 * Each part shows its points and the reason, and the performance parts use only the account's own
 * past posts. It's a guide to strengthen a post, not a prediction of likes or reach.
 */
import { getPlatform } from "@/lib/platforms";
import { localDayHour, windowOf } from "@/lib/analytics/best-time";

export type GroupPerf = { er: number | null; posts: number };
export type AccountPerformance = {
  overall: number | null;
  byFormat: Record<string, GroupPerf>;
  byPillar: Record<string, GroupPerf>;
  /** Hashtags used 3+ times on this account whose posts beat its average engagement. */
  topHashtags?: { tag: string; er: number; uses: number }[];
};

export type ScorePart = { key: string; label: string; points: number; max: number; reason: string };
export type ContentScore = { total: number; grade: "strong" | "good" | "needs_work"; parts: ScorePart[] };

export type ScoreInput = {
  platform: string;
  format: string;
  goal: string;
  hook: string;
  caption: string;
  cta: string;
  hashtags: string[];
  reviewFlags: string[];
  pillarName: string | null;
  scheduledAt: string | null;
  timeZone: string;
  bestTimes: { day: number; startHour: number; label: string }[];
  performance: AccountPerformance | null;
  formatLabel: (format: string) => string;
};

/** Below this many posts a format or pillar comparison isn't meaningful. */
const MIN_POSTS = 3;
const HOOK_MAX = 125;
const pct = (v: number) => `${v.toFixed(1)}%`;

/** Points for a group (format or pillar) based on how it performs against the account's average. */
function perfPart(key: string, label: string, max: number, name: string, group: GroupPerf | undefined, overall: number | null): ScorePart {
  if (!group || group.er === null || overall === null || overall === 0 || group.posts < MIN_POSTS) {
    const n = group?.posts ?? 0;
    return { key, label, points: Math.round(max * 0.6), max, reason: `Not enough past ${name} posts to compare (${n}; needs ${MIN_POSTS}). Neutral score.` };
  }
  const ratio = group.er / overall;
  const points = ratio >= 1.1 ? max : ratio >= 0.9 ? Math.round(max * 0.75) : ratio >= 0.7 ? Math.round(max * 0.45) : Math.round(max * 0.2);
  const comparison = ratio >= 1.1 ? "above" : ratio >= 0.9 ? "about the same as" : "below";
  return { key, label, points, max, reason: `Your ${name} posts average ${pct(group.er)}, ${comparison} your ${pct(overall)} overall (${group.posts} posts).` };
}

export function scoreContent(input: ScoreInput): ContentScore {
  const p = getPlatform(input.platform);
  const parts: ScorePart[] = [];
  const hook = input.hook.trim();
  const text = [input.hook, input.caption, input.cta].join("\n");

  // Hook: the first line decides whether people stop scrolling.
  if (!hook) parts.push({ key: "hook", label: "Hook", points: 0, max: 15, reason: "Add a short opening line that gives people a reason to keep reading." });
  else if (hook.length > HOOK_MAX) parts.push({ key: "hook", label: "Hook", points: 8, max: 15, reason: `Hook is ${hook.length} characters; feeds often cut it off after about ${HOOK_MAX}.` });
  else parts.push({ key: "hook", label: "Hook", points: 15, max: 15, reason: "Short, clear opening line." });

  // Call to action.
  if (input.cta.trim()) parts.push({ key: "cta", label: "Call to action", points: 15, max: 15, reason: "Tells people what to do next." });
  else if (input.goal === "awareness")
    parts.push({ key: "cta", label: "Call to action", points: 8, max: 15, reason: "Awareness posts can skip a CTA, but a light one (save, share, follow) still helps." });
  else parts.push({ key: "cta", label: "Call to action", points: 0, max: 15, reason: `A ${input.goal} post needs a clear next step, e.g. "DM us to book".` });

  // Length within the platform's norms.
  const body = input.caption.trim().length + hook.length;
  if (body < 40) parts.push({ key: "length", label: "Length", points: 4, max: 10, reason: "Very short. Add a detail or reason to care." });
  else if (body > p.captionLimit * 0.8) parts.push({ key: "length", label: "Length", points: 5, max: 10, reason: `Close to ${p.name}'s ${p.captionLimit.toLocaleString("en-IN")}-character limit. Consider trimming.` });
  else parts.push({ key: "length", label: "Length", points: 10, max: 10, reason: `A comfortable length for ${p.name}.` });

  // Hashtags within the recommended range.
  const [lo, hi] = p.recommendedHashtags;
  const n = input.hashtags.length;
  if (n >= lo && n <= hi) parts.push({ key: "hashtags", label: "Hashtags", points: 10, max: 10, reason: `${n} hashtag${n === 1 ? "" : "s"}, within the ${lo}–${hi} usually recommended for ${p.name}.` });
  else if (n > hi) parts.push({ key: "hashtags", label: "Hashtags", points: 4, max: 10, reason: `${n} hashtags is more than the ${lo}–${hi} usually recommended for ${p.name}.` });
  else parts.push({ key: "hashtags", label: "Hashtags", points: 5, max: 10, reason: `Add ${lo - n} more relevant hashtag${lo - n === 1 ? "" : "s"} (${lo}–${hi} recommended for ${p.name}).` });

  // Format and pillar, from the account's own results.
  const perf = input.performance;
  const fLabel = input.formatLabel(input.format);
  // "Single post" → "single posts", "Reel" → "reel posts", so the reason reads naturally.
  parts.push(perfPart("format", "Format", 15, fLabel.toLowerCase().replace(/ post$/, ""), perf?.byFormat[input.format], perf?.overall ?? null));
  if (!input.pillarName) parts.push({ key: "pillar", label: "Content pillar", points: 5, max: 15, reason: "Tag a content pillar so results can be compared by topic." });
  else parts.push(perfPart("pillar", "Content pillar", 15, `“${input.pillarName}”`, perf?.byPillar[input.pillarName], perf?.overall ?? null));

  // Timing.
  if (input.bestTimes.length === 0) parts.push({ key: "timing", label: "Timing", points: 7, max: 10, reason: "Not enough past posts to recommend a time yet. Neutral score." });
  else if (!input.scheduledAt) parts.push({ key: "timing", label: "Timing", points: 5, max: 10, reason: `Not scheduled yet. Your best window is ${input.bestTimes[0]!.label}.` });
  else {
    const { day, hour } = localDayHour(new Date(input.scheduledAt), input.timeZone);
    const match = input.bestTimes.find((b) => b.day === day && windowOf(b.startHour) === windowOf(hour));
    parts.push(
      match
        ? { key: "timing", label: "Timing", points: 10, max: 10, reason: `Scheduled in one of your best windows (${match.label}).` }
        : { key: "timing", label: "Timing", points: 5, max: 10, reason: `Scheduled outside your best windows. Try ${input.bestTimes[0]!.label}.` },
    );
  }

  // Ready to publish: no unfilled placeholders or open review flags.
  const placeholders = text.match(/\[[^\]\n]{2,80}\]/g) ?? [];
  if (placeholders.length) parts.push({ key: "review", label: "Ready to publish", points: 0, max: 10, reason: `Replace ${placeholders.length} placeholder${placeholders.length === 1 ? "" : "s"} such as ${placeholders[0]}.` });
  else if (input.reviewFlags.length)
    parts.push({ key: "review", label: "Ready to publish", points: 4, max: 10, reason: `${input.reviewFlags.length} review flag${input.reviewFlags.length === 1 ? "" : "s"} to check.` });
  else parts.push({ key: "review", label: "Ready to publish", points: 10, max: 10, reason: "No placeholders or review flags." });

  const total = parts.reduce((s, x) => s + x.points, 0);
  return { total, grade: total >= 80 ? "strong" : total >= 60 ? "good" : "needs_work", parts };
}
