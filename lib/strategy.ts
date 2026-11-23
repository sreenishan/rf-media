/**
 * Weekly plan generation (pure). Rotates pillars weighted by past performance, prefers the best
 * format per platform, places posts in best-time windows when known, and flags duplicates.
 */
export type PlanPillar = { id: string; name: string; objective: string; engagementRate: number | null; posts: number };
export type PlanSlot = { day: number; hour: number }; // day: 0=Sun
/**
 * `bestSlots`: the account's own best windows, ranked, worked out in its posts' time zone (postZone).
 * `busyDays`: the dates, in that zone, that already hold a post (its ideas' dates are local to it too).
 */
export type PlanAccount = { id: string; platform: string; formats: string[]; bestFormat: string | null; bestSlots?: PlanSlot[]; busyDays?: string[] };

export type ProposedItem = {
  date: string; // YYYY-MM-DD in the account's time zone (postZone)
  time: string; // HH:mm in the account's time zone
  accountId: string;
  pillarId: string | null;
  pillarName: string;
  format: string;
  goal: string;
  title: string;
  why: string;
  duplicateOf: string | null;
};

const PROMPTS: Record<string, string[]> = {
  awareness: ["A quick tip about {topic}", "A common myth about {topic}", "What most people get wrong about {topic}"],
  engagement: ["Ask your audience: favourite {topic}?", "This or that: {topic} edition", "Behind the scenes: {topic}"],
  leads: ["How {topic} works — and how to book", "FAQ: answering questions about {topic}", "Who {topic} is for (and who it isn't)"],
  sales: ["This week's offer on {topic}", "What's included in {topic}", "Limited slots for {topic}"],
  followers: ["Save this: {topic} checklist", "3 steps to get started with {topic}", "Follow for more on {topic}"],
  retention: ["Thank you to our regulars: {topic}", "Getting the most from {topic}", "What's new with {topic}"],
};

export function normalizeTitle(t: string) {
  return t.toLowerCase().replace(/[^a-z0-9\s]/g, "").replace(/\s+/g, " ").trim();
}

/** Jaccard similarity over word sets — used to flag near-duplicate ideas. */
export function similarity(a: string, b: string) {
  const A = new Set(normalizeTitle(a).split(" ").filter((w) => w.length > 2));
  const B = new Set(normalizeTitle(b).split(" ").filter((w) => w.length > 2));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

function addDays(key: string, n: number) {
  const d = new Date(`${key}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

export function generateWeeklyPlan(input: {
  weekStart: string; // YYYY-MM-DD, the week's first day (any weekday; the form suggests a Monday)
  postsPerWeek: number;
  accounts: PlanAccount[];
  pillars: PlanPillar[];
  products: string[];
  existingTitles: string[];
  existingDays: string[]; // days already holding posts (an account's own busyDays, in its zone, take precedence)
}): ProposedItem[] {
  const { accounts, pillars } = input;
  if (!accounts.length || !pillars.length) return [];
  // Spread posts across the week, one a day: each post prefers its own account's best-time days, then
  // fills evenly.
  const dayOrder = [1, 3, 5, 2, 4, 6, 0];
  const used = new Set<number>();
  // Each weekday's date is its first one on or after weekStart, so a slot always lands on its own weekday.
  const firstDay = new Date(`${input.weekStart}T12:00:00Z`).getUTCDay();
  // Pillar rotation ordered by past engagement rate; every active pillar appears when there are enough slots.
  const sorted = [...pillars].sort((a, b) => (b.engagementRate ?? 0) - (a.engagementRate ?? 0));
  // Best performers come first in each cycle, so they get the extra slots when posts don't divide evenly.
  const rotation = Array.from({ length: input.postsPerWeek }, (_, i) => sorted[i % sorted.length]!);
  const topics = input.products.length ? input.products : ["our services"];
  const out: ProposedItem[] = [];
  for (let i = 0; i < Math.min(7, input.postsPerWeek); i++) {
    const pillar = rotation[i]!;
    const account = accounts[i % accounts.length]!;
    const best = account.bestSlots ?? [];
    const day = [...best.map((s) => s.day), ...dayOrder].find((d) => !used.has(d))!;
    used.add(day);
    const slot = best.find((s) => s.day === day);
    const hour = slot?.hour ?? (i % 2 === 0 ? 10 : 18);
    const date = addDays(input.weekStart, (day - firstDay + 7) % 7);
    const goal = pillar.objective in PROMPTS ? pillar.objective : "engagement";
    const variants = PROMPTS[goal]!;
    const topic = topics[i % topics.length]!;
    const title = variants[i % variants.length]!.replace("{topic}", topic);
    const format = account.bestFormat && account.formats.includes(account.bestFormat) ? account.bestFormat : account.formats[0]!;
    const dup = input.existingTitles.find((t) => similarity(t, title) >= 0.6) ?? null;
    const why = [
      pillar.engagementRate !== null ? `“${pillar.name}” averages ${pillar.engagementRate.toFixed(1)}% engagement over ${pillar.posts} posts` : `Keeps “${pillar.name}” in your mix`,
      slot ? "scheduled in one of your best-performing windows" : "default time — not enough data for a best-time window",
      account.bestFormat === format ? `${format} is your strongest format on this account` : null,
      (account.busyDays ?? input.existingDays).includes(date) ? "note: you already have a post this day" : null,
    ]
      .filter(Boolean)
      .join("; ");
    out.push({ date, time: `${String(hour).padStart(2, "0")}:00`, accountId: account.id, pillarId: pillar.id, pillarName: pillar.name, format, goal, title, why, duplicateOf: dup });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}
