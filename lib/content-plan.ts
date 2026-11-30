/**
 * Multi-day content plans (pure). Decides when each post goes out, on which account, and in which
 * category, then supplies topics when the AI outline is missing or repeats itself.
 */
import { getPlatform, videoFormatFor, type Format } from "@/lib/platforms";
import { similarity } from "@/lib/strategy";

export const PLAN_LENGTHS = [7, 15, 30] as const;
export const MAX_POSTS_PER_DAY = 3;
/**
 * A plan's posts are made in batches of whole days, at most this many posts each: the first batch when
 * the plan is made, each later one PLAN_BATCH_LEAD_DAYS before the posts made so far run out (runPlanBatches).
 * So a long plan never needs all its AI generations, or one huge outline, at once, and every day it
 * promises still gets its posts.
 */
export const PLAN_BATCH_POSTS = 60;
export const PLAN_BATCH_LEAD_DAYS = 3;
export const DEFAULT_TIMES = ["10:00", "18:00", "13:00"];

/** Category presets. Each describes a kind of post, never a fact about the business. */
export const PLAN_CATEGORIES = [
  { key: "tip", label: "Educational tip", hint: "a practical tip the audience can use today" },
  { key: "spotlight", label: "Product or service spotlight", hint: "what one product or service is, who it's for and how to get it" },
  { key: "faq", label: "Customer question (FAQ)", hint: "answer one question customers commonly ask" },
  { key: "behind", label: "Behind the scenes", hint: "how the work is done or what a day looks like (no invented details)" },
  { key: "engage", label: "Conversation starter", hint: "a question or poll that invites comments" },
  { key: "myth", label: "Myth vs fact", hint: "correct one common misconception in the field" },
  { key: "offer", label: "Offer or announcement", hint: "only offers or news stated in the brand profile; otherwise a [placeholder]" },
  { key: "community", label: "Local or community", hint: "connect the business to its area or customers' everyday life" },
] as const;

export const HASHTAG_PREFS = [
  { value: "recommended", label: "Platform's recommended number" },
  { value: "few", label: "A few (up to 3)" },
  { value: "none", label: "No hashtags" },
] as const;
export type HashtagPref = (typeof HASHTAG_PREFS)[number]["value"];

export type PlanCategory = { key: string; label: string; hint: string; pillarId?: string | null };
export type BestSlot = { day: number; hour: number }; // day: 0 = Sunday, ranked best first
/** `best`: the account's own best windows, worked out in its posts' time zone (postZone), so its weekdays and hours are its audience's. */
export type PlanAccount = { id: string; platform: string; best?: BestSlot[] };

export type PlannedSlot = {
  index: number;
  /** YYYY-MM-DD and HH:mm in the account's time zone (postZone): "10:00" is 10:00 for that account's audience. */
  date: string;
  time: string;
  accountId: string;
  platform: string;
  format: Format;
  category: PlanCategory;
  timeReason: "chosen" | "best" | "default";
};

export function addDays(key: string, n: number) {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function weekday(key: string) {
  return new Date(`${key}T12:00:00Z`).getUTCDay();
}

const hhmm = (hour: number) => `${String(hour).padStart(2, "0")}:00`;

/** The format a plan post uses on a platform: the chosen one if the platform has it, else its main format. */
export function planFormat(platform: string, wanted: string): Format {
  const formats = getPlatform(platform).formats;
  return (formats as string[]).includes(wanted) ? (wanted as Format) : formats[0]!;
}

/**
 * Times for one day: the user's times if given; otherwise that weekday's best windows, then the
 * account's best windows on any day, then sensible defaults. Sorted through the day.
 */
export function timesForDay(date: string, perDay: number, chosen: string[], best: BestSlot[]): { time: string; reason: PlannedSlot["timeReason"] }[] {
  if (chosen.length) return [...chosen].sort().slice(0, perDay).map((time) => ({ time, reason: "chosen" as const }));
  const day = weekday(date);
  const out: { time: string; reason: PlannedSlot["timeReason"] }[] = [];
  const add = (time: string, reason: PlannedSlot["timeReason"]) => {
    if (out.length < perDay && !out.some((o) => o.time === time)) out.push({ time, reason });
  };
  for (const s of best.filter((b) => b.day === day)) add(hhmm(s.hour), "best");
  for (const s of best) add(hhmm(s.hour), "best");
  for (const t of DEFAULT_TIMES) add(t, "default");
  return out.sort((a, b) => a.time.localeCompare(b.time));
}

/**
 * Every post slot in the plan: dates, times, account rotation and a balanced category mix. Each slot's
 * date and time are the account's own local ones: chosen times apply to every account in its own zone,
 * and best windows are each account's own.
 */
export function planSlots(input: {
  startDate: string;
  days: number;
  postsPerDay: number;
  accounts: PlanAccount[];
  format: string; // "auto" or a format id
  /** Make about one post in three (each account's 3rd, 6th, …) a Reel or video. */
  videos?: boolean;
  categories: PlanCategory[];
  times: string[];
}): PlannedSlot[] {
  const { accounts, categories } = input;
  if (!accounts.length || !categories.length) return [];
  const perDay = Math.max(1, Math.min(MAX_POSTS_PER_DAY, input.postsPerDay));
  const out: PlannedSlot[] = [];
  const perAccount = new Map<string, number>();
  for (let d = 0; d < input.days; d++) {
    const date = addDays(input.startDate, d);
    // Posts per day is per account: each account gets its own post in every time slot, at the time its
    // own best windows give (so the nth slot of a day can be at different times for different accounts).
    const times = accounts.map((account) => timesForDay(date, perDay, input.times, account.best ?? []));
    const slotsToday = Math.max(...times.map((t) => t.length));
    for (let k = 0; k < slotsToday; k++) {
      for (const [a, account] of accounts.entries()) {
        const slot = times[a]![k];
        if (!slot) continue;
        const { time, reason } = slot;
        const i = out.length;
        // Each account cycles through every category (an even mix, never the same one twice in a row
        // when there are two or more), offset per account so posts in the same slot differ.
        const n = perAccount.get(account.id) ?? 0;
        perAccount.set(account.id, n + 1);
        const category = categories[(n + a) % categories.length]!;
        const format = planFormat(account.platform, input.format === "auto" ? "" : input.format);
        const video = input.videos && n % 3 === 2 ? videoFormatFor(account.platform) : null;
        out.push({ index: i, date, time, accountId: account.id, platform: account.platform, format: video ?? format, category, timeReason: reason });
      }
    }
  }
  return out;
}

/**
 * The next batch: whole plan days from the first slot, as many as fit in `max` posts (none when not even
 * the first day fits). `next` is the first day left for a later batch, or null when nothing is left.
 * Slots must be in date order, as planSlots makes them.
 */
export function takeBatch<T extends { date: string }>(slots: T[], max = PLAN_BATCH_POSTS): { slots: T[]; next: string | null } {
  const out: T[] = [];
  let i = 0;
  while (i < slots.length) {
    let j = i;
    while (j < slots.length && slots[j]!.date === slots[i]!.date) j++;
    if (out.length + (j - i) > max) return { slots: out, next: slots[i]!.date };
    out.push(...slots.slice(i, j));
    i = j;
  }
  return { slots: out, next: null };
}

export type Topic = { title: string; angle: string };

const FALLBACK: Record<string, string[]> = {
  tip: ["A quick tip about {p}", "One mistake to avoid with {p}", "How to get more from {p}", "A beginner's guide to {p}"],
  spotlight: ["Spotlight: {p}", "What's included in {p}", "Who {p} is for", "Why people choose {p}"],
  faq: ["Your question answered: {p}", "FAQ: how {p} works", "What to expect from {p}", "Common questions about {p}"],
  behind: ["Behind the scenes: {p}", "How we prepare {p}", "A day working on {p}", "The work that goes into {p}"],
  engage: ["Tell us: what matters most to you about {p}?", "This or that: {p} edition", "Your favourite thing about {p}?", "What would you like to know about {p}?"],
  myth: ["Myth vs fact: {p}", "What people get wrong about {p}", "The truth about {p}", "Clearing up a myth about {p}"],
  offer: ["News about {p}", "Now available: {p}", "Don't miss {p}", "An update on {p}"],
  community: ["{p} in our neighbourhood", "How {p} fits into your week", "Thank you to our community: {p}", "{p}, the local way"],
};

/** Neutral templates for content pillars and for when a category's own templates run out. */
const GENERIC = ["{c}: {p}", "{c}: a quick tip about {p}", "{c}: a question about {p}", "{c}: how {p} works", "{c}: a myth about {p}", "{c}: who {p} is for", "{c}: getting more from {p}", "{c}: what's new with {p}"];

/**
 * A template topic for a slot, used when the AI outline is unavailable or repeats itself. `attempt`
 * steps through the category's templates first, then the products, so retries always differ.
 */
export function fallbackTopic(category: PlanCategory, index: number, products: string[], attempt = 0): Topic {
  const own = FALLBACK[category.key] ?? [];
  const variants = [...own, ...GENERIC.filter((g) => !own.includes(g))];
  const items = products.length ? products : ["our services"];
  const product = items[(index + Math.floor(attempt / variants.length)) % items.length]!;
  const variant = variants[(Math.floor(index / items.length) + attempt) % variants.length]!;
  return { title: variant.replace("{c}", category.label).replace("{p}", product), angle: `${category.label}: ${category.hint}.` };
}

/**
 * One topic per slot: the AI's where it's usable, otherwise a template. Any topic too similar to an
 * earlier one in the plan or a recent post is replaced, so the plan never repeats itself.
 */
export function assignTopics(slots: PlannedSlot[], ai: Topic[], products: string[], recentTitles: string[]): (Topic & { source: "ai" | "template" })[] {
  const taken: string[] = [...recentTitles];
  const same = (t: string) => taken.some((x) => x.trim().toLowerCase() === t.trim().toLowerCase());
  // AI topics are checked for near-duplicates; templates share wording by design, so only exact repeats count.
  const isDup = (t: string) => same(t) || taken.some((x) => similarity(x, t) >= 0.6);
  return slots.map((slot, i) => {
    const candidate = ai[i];
    if (candidate && candidate.title.trim().length >= 3 && !isDup(candidate.title)) {
      taken.push(candidate.title);
      return { title: candidate.title.trim().slice(0, 150), angle: candidate.angle.trim().slice(0, 400), source: "ai" as const };
    }
    for (let k = 0; k < 64; k++) {
      const t = fallbackTopic(slot.category, i, products, k);
      if (!same(t.title)) {
        taken.push(t.title);
        return { ...t, source: "template" as const };
      }
    }
    const t = fallbackTopic(slot.category, i, products);
    const numbered = { title: `${t.title} (part ${i + 1})`, angle: t.angle };
    taken.push(numbered.title);
    return { ...numbered, source: "template" as const };
  });
}

/** Applies the hashtag preference to generated hashtags, keeping only characters the editor accepts. */
export function applyHashtagPref(hashtags: string[], pref: HashtagPref, platform: string): string[] {
  const clean = [...new Set(hashtags.map((h) => h.replace(/[^\p{L}\p{M}\p{N}_]/gu, "")).filter(Boolean))];
  if (pref === "none") return [];
  if (pref === "few") return clean.slice(0, 3);
  return clean.slice(0, Math.max(1, getPlatform(platform).recommendedHashtags[1]));
}

/** Plain-language reason for a slot, shown on the plan page. */
export function slotReason(slot: Pick<PlannedSlot, "category" | "timeReason">): string {
  const time = { chosen: "at the time you chose", best: "in one of your best-performing time windows", default: "at a default time (not enough post data yet for best times)" }[slot.timeReason];
  return `${slot.category.label}, posted ${time}.`;
}

export type OutlineEntry = { id: string; title: string; angle: string; category: string; pillarId: string | null; why: string; source: "ai" | "template" };

/** Stored in ContentPlan.settings (JSON). */
export type PlanSettings = {
  accountIds: string[];
  categories: string[];
  goal: string;
  tone: string;
  language: string;
  format: string;
  videos: boolean;
  length: "short" | "medium" | "long";
  hashtags: HashtagPref;
  cta: string;
  times: string[];
  notes: string;
  campaignId: string | null;
  outline: OutlineEntry[];
  /**
   * The first plan day (YYYY-MM-DD) whose posts haven't been made yet, or null when every day has its
   * posts. Undefined on plans made before batches, which were cut off at 60 posts (see runPlanBatches).
   */
  batchEnd?: string | null;
  /** Why the last batch couldn't be made (credits, billing, accounts), shown on the plan's page. */
  batchNote?: string | null;
};

export function parsePlanSettings(json: string): PlanSettings {
  let raw: Partial<PlanSettings> = {};
  try {
    raw = JSON.parse(json) as Partial<PlanSettings>;
  } catch {
    raw = {};
  }
  return {
    accountIds: raw.accountIds ?? [],
    categories: raw.categories ?? [],
    goal: raw.goal ?? "engagement",
    tone: raw.tone ?? "friendly",
    language: raw.language ?? "English",
    format: raw.format ?? "auto",
    videos: raw.videos === true,
    length: raw.length ?? "medium",
    hashtags: raw.hashtags ?? "recommended",
    cta: raw.cta ?? "",
    times: raw.times ?? [],
    notes: raw.notes ?? "",
    campaignId: raw.campaignId ?? null,
    outline: raw.outline ?? [],
    ...(raw.batchEnd !== undefined ? { batchEnd: raw.batchEnd } : {}),
    batchNote: raw.batchNote ?? null,
  };
}

/** What the editor needs to write a plan post again the way the plan wrote it. */
export type PlanPostBrief = {
  topic: string;
  tone: string;
  language: string;
  length: PlanSettings["length"];
  cta: string;
  notes: string;
  hashtags: HashtagPref;
};

/**
 * The brief for one plan post: its topic (title and the outline's angle) and the plan's tone, language,
 * length, call to action, notes and hashtag preference. A plan post keeps its topic in the plan's outline,
 * not on the post, so without this "Write it again" has no topic and falls back to the brand's language.
 * Sized to what generateSchema accepts.
 */
export function planPostBrief(settings: PlanSettings, post: { id: string; title: string }): PlanPostBrief {
  const entry = settings.outline.find((o) => o.id === post.id);
  // The post's own title first: it starts as the outline's and follows any edit made since.
  const title = (post.title.trim() || entry?.title.trim() || "").replace(/[.\s]+$/, "");
  const angle = entry?.angle.trim() ?? "";
  return {
    topic: [title, angle].filter(Boolean).join(". ").slice(0, 500).trim(),
    tone: settings.tone.slice(0, 40) || "friendly",
    language: settings.language.slice(0, 40) || "English",
    length: (["short", "medium", "long"] as const).includes(settings.length) ? settings.length : "medium",
    cta: settings.cta.trim().slice(0, 200),
    notes: settings.notes.trim().slice(0, 1000),
    hashtags: HASHTAG_PREFS.some((h) => h.value === settings.hashtags) ? settings.hashtags : "recommended",
  };
}
