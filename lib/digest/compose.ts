/**
 * Weekly email digest: turns last week's numbers into a short plain-text email (pure, testable).
 * "Last week" is the workspace's own Monday-to-Sunday week (see digestWeek in send.ts).
 * Numbers are the same ones the dashboard shows; nothing is estimated.
 */
import { formatCurrency, formatNumber, formatPercent } from "@/lib/utils";

export type DigestInput = {
  userName: string;
  workspaceName: string;
  periodLabel: string;
  isDemo: boolean;
  kpis: {
    posts: number;
    postsPrev: number;
    reach: number;
    /** What the reach figure adds up ("Daily reach, added up"); plain "Reach" when not given. */
    reachLabel?: string;
    reachChange: number | null;
    engagementRate: number | null;
    engagementRateChange: number | null;
    followerChange: number | null;
    clicks: number;
    clicksChange: number | null;
    leads: number;
    leadsPrev: number;
    wonRevenue: number;
  };
  advisor: { headline: string; suggestion: string | null };
  upcoming: { when: string; platform: string; title: string }[];
  links: { dashboard: string; calendar: string; settings: string; unsubscribe: string };
};

const firstName = (name: string) => name.trim().split(/\s+/)[0] || "there";

function change(pctChange: number | null) {
  if (pctChange === null || !Number.isFinite(pctChange)) return "";
  const r = Math.round(pctChange);
  if (r === 0) return " (same as the week before)";
  return ` (${r > 0 ? "up" : "down"} ${Math.abs(r)}% vs the week before)`;
}

export function composeDigest(d: DigestInput): { subject: string; text: string } {
  const k = d.kpis;
  const lines: string[] = [];
  lines.push(`Hi ${firstName(d.userName)},`, "", `Here's how ${d.workspaceName} did last week (${d.periodLabel}).`);
  if (d.isDemo) lines.push("Note: some numbers come from a demo account, not real results.");

  lines.push("", "LAST WEEK");
  lines.push(`- Posts published: ${formatNumber(k.posts)} (${formatNumber(k.postsPrev)} the week before)`);
  lines.push(`- ${k.reachLabel ?? "Reach"}: ${formatNumber(k.reach)}${change(k.reachChange)}`);
  if (k.engagementRate !== null) {
    const pts = k.engagementRateChange;
    const ptsText = pts === null ? "" : Math.abs(pts) < 0.05 ? " (no change)" : ` (${pts > 0 ? "up" : "down"} ${Math.abs(pts).toFixed(1)} pts)`;
    lines.push(`- Engagement rate: ${formatPercent(k.engagementRate)}${ptsText}`);
  }
  if (k.followerChange !== null) lines.push(`- Follower change: ${k.followerChange >= 0 ? "+" : ""}${formatNumber(k.followerChange)}`);
  lines.push(`- Link clicks: ${formatNumber(k.clicks)}${change(k.clicksChange)}`);
  lines.push(`- New leads: ${formatNumber(k.leads)} (${formatNumber(k.leadsPrev)} the week before)`);
  if (k.wonRevenue > 0) lines.push(`- Won revenue: ${formatCurrency(k.wonRevenue)} (entered by your team)`);

  lines.push("", "GROWTH ADVISOR", d.advisor.headline);
  if (d.advisor.suggestion) lines.push(d.advisor.suggestion);

  lines.push("", "THIS WEEK");
  if (d.upcoming.length === 0) lines.push(`Nothing scheduled yet. Plan your week: ${d.links.calendar}`);
  else for (const u of d.upcoming) lines.push(`- ${u.when} · ${u.platform} · ${u.title}`);

  lines.push("", `Open your dashboard: ${d.links.dashboard}`);
  lines.push(
    "",
    "—",
    `You're getting this weekly summary as a member of ${d.workspaceName} on RF Media.`,
    `Stop these emails: ${d.links.unsubscribe}`,
    `Or change it in Settings: ${d.links.settings}`,
  );

  const reachNote = k.reachChange !== null && Math.abs(k.reachChange) >= 5 ? `, reach ${k.reachChange > 0 ? "up" : "down"} ${Math.abs(Math.round(k.reachChange))}%` : "";
  return { subject: `${d.workspaceName}: your week on social${reachNote}`, text: lines.join("\n") };
}
