/**
 * Lead scoring (rules-based, transparent). Ranks open leads so the team follows up on the most
 * promising ones first. Every point has a reason, and the history-based parts use only this
 * workspace's own closed leads. It's a prioritisation aid, not a probability of closing.
 *
 *   Stage          up to 35  (new 10 · contacted 20 · qualified 35)
 *   Value          up to 20  (at or above your typical won deal 20 · any value 12)
 *   Source         up to 20  (from your win rate by source; neutral 10 with too little history)
 *   Campaign       up to 15  (campaign that has won deals before 15 · other campaign 8)
 *   Follow-up      up to 10  (updated ≤3 days 10 · ≤7 days 6 · ≤14 days 3)
 */
export type LeadForScore = { id: string; source: string; campaignId: string | null; status: string; valueAmount: number | null; updatedAt: Date };
export type ClosedLead = { id: string; source: string; campaignId: string | null; status: string; valueAmount: number | null };
export type ScorePart = { label: string; points: number; max: number; reason: string };
export type LeadScore = { score: number; band: "hot" | "warm" | "cold"; parts: ScorePart[] };

export const OPEN_STATUSES = ["new", "contacted", "qualified"];
/** Closed leads from a source needed before its win rate counts. */
export const MIN_SOURCE_HISTORY = 5;
const DAY = 86400_000;

const STAGE_POINTS: Record<string, number> = { new: 10, contacted: 20, qualified: 35 };

function median(values: number[]): number | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
}

export type ScoringContext = {
  overallWinRate: number | null;
  sourceWinRate: Map<string, { rate: number; closed: number }>;
  /** Campaigns with at least one won lead, and the ids of those won leads. */
  campaignWins: Map<string, Set<string>>;
  medianWonValue: number | null;
};

/** Builds win rates and typical deal size from the workspace's own won and lost leads. */
export function scoringContext(all: ClosedLead[]): ScoringContext {
  const closed = all.filter((l) => l.status === "won" || l.status === "lost");
  const won = closed.filter((l) => l.status === "won");
  const bySource = new Map<string, { won: number; closed: number }>();
  for (const l of closed) {
    const s = bySource.get(l.source) ?? { won: 0, closed: 0 };
    s.closed++;
    if (l.status === "won") s.won++;
    bySource.set(l.source, s);
  }
  const campaignWins = new Map<string, Set<string>>();
  for (const l of won) if (l.campaignId) campaignWins.set(l.campaignId, (campaignWins.get(l.campaignId) ?? new Set()).add(l.id));
  return {
    overallWinRate: closed.length ? won.length / closed.length : null,
    sourceWinRate: new Map([...bySource].map(([k, v]) => [k, { rate: v.won / v.closed, closed: v.closed }])),
    campaignWins,
    medianWonValue: median(won.map((l) => l.valueAmount).filter((v): v is number => v !== null && v > 0)),
  };
}

export function scoreLead(lead: LeadForScore, ctx: ScoringContext, sourceLabel: (s: string) => string, now = new Date()): LeadScore | null {
  if (!OPEN_STATUSES.includes(lead.status)) return null;
  const parts: ScorePart[] = [];

  const stage = STAGE_POINTS[lead.status] ?? 10;
  parts.push({ label: "Stage", points: stage, max: 35, reason: lead.status === "qualified" ? "Qualified: closest to a sale." : lead.status === "contacted" ? "Contacted, not yet qualified." : "New: not contacted yet." });

  if (lead.valueAmount && lead.valueAmount > 0) {
    const big = ctx.medianWonValue !== null && lead.valueAmount >= ctx.medianWonValue;
    parts.push({
      label: "Value",
      points: big ? 20 : 12,
      max: 20,
      reason: big ? "At or above your typical won deal." : ctx.medianWonValue !== null ? "Below your typical won deal." : "Has an expected value.",
    });
  } else parts.push({ label: "Value", points: 0, max: 20, reason: "No expected value entered." });

  const src = ctx.sourceWinRate.get(lead.source);
  const name = sourceLabel(lead.source);
  if (!src || src.closed < MIN_SOURCE_HISTORY || ctx.overallWinRate === null) {
    parts.push({ label: "Source", points: 10, max: 20, reason: `Not enough closed ${name} leads to compare yet (${src?.closed ?? 0}; needs ${MIN_SOURCE_HISTORY}).` });
  } else {
    const pct = Math.round(src.rate * 100);
    const avg = Math.round(ctx.overallWinRate * 100);
    const points = src.rate >= ctx.overallWinRate * 1.1 ? 20 : src.rate >= ctx.overallWinRate * 0.9 ? 14 : 6;
    parts.push({ label: "Source", points, max: 20, reason: `${name} leads close ${pct}% of the time vs ${avg}% overall (${src.closed} closed).` });
  }

  if (!lead.campaignId) parts.push({ label: "Campaign", points: 0, max: 15, reason: "Not linked to a campaign." });
  else {
    const wins = ctx.campaignWins.get(lead.campaignId);
    const otherWins = wins ? [...wins].filter((id) => id !== lead.id).length : 0;
    parts.push(
      otherWins > 0
        ? { label: "Campaign", points: 15, max: 15, reason: `From a campaign that has won ${otherWins} deal${otherWins === 1 ? "" : "s"}.` }
        : { label: "Campaign", points: 8, max: 15, reason: "From a campaign with no won deals yet." },
    );
  }

  const days = Math.floor((now.getTime() - lead.updatedAt.getTime()) / DAY);
  const fresh = days <= 3 ? 10 : days <= 7 ? 6 : days <= 14 ? 3 : 0;
  parts.push({
    label: "Follow-up",
    points: fresh,
    max: 10,
    reason: days <= 0 ? "Updated today." : fresh === 0 ? `No update in ${days} days. Follow up soon.` : `Last updated ${days} day${days === 1 ? "" : "s"} ago.`,
  });

  const score = parts.reduce((s, p) => s + p.points, 0);
  return { score, band: score >= 70 ? "hot" : score >= 40 ? "warm" : "cold", parts };
}
