import "server-only";
import { db } from "@/lib/db";
import { sendEmail, appUrl } from "@/lib/mailer";
import { signValue } from "@/lib/crypto";
import { overview, rangeFromParam, bestTimeFor } from "@/lib/analytics/queries";
import { growthAdvice } from "@/lib/analytics/advisor";
import { getEntitlements } from "@/lib/billing/entitlements";
import { FORMAT_LABELS, getPlatform, type Format } from "@/lib/platforms";
import { formatInZone } from "@/lib/time";
import { composeDigest } from "@/lib/digest/compose";

export const UNSUBSCRIBE_PURPOSE = "digest-unsubscribe";
/** A cron retry or a second run in the same week never sends twice. */
const MIN_GAP_MS = 6 * 86400_000;

export function unsubscribeUrl(memberId: string) {
  return appUrl(`/unsubscribe?m=${encodeURIComponent(memberId)}&t=${signValue(UNSUBSCRIBE_PURPOSE, memberId)}`);
}

/** Builds the digest for one workspace, or null when there's nothing worth sending yet. */
async function workspaceDigestData(workspaceId: string, timeZone: string, now: Date) {
  const range = rangeFromParam("7", now);
  const prevFrom = new Date(range.from.getTime() - 7 * 86400_000);
  const [ov, best, upcoming, leads, leadsPrev, won] = await Promise.all([
    overview(workspaceId, range),
    bestTimeFor(workspaceId, { timeZone }),
    db.contentItem.findMany({
      where: { workspaceId, status: { in: ["scheduled", "approved"] }, scheduledAt: { gte: now, lt: new Date(now.getTime() + 7 * 86400_000) } },
      include: { socialAccount: { select: { platform: true } } },
      orderBy: { scheduledAt: "asc" },
      take: 10,
    }),
    db.lead.count({ where: { workspaceId, createdAt: { gte: range.from, lte: range.to } } }),
    db.lead.count({ where: { workspaceId, createdAt: { gte: prevFrom, lt: range.from } } }),
    db.lead.aggregate({ where: { workspaceId, status: "won", updatedAt: { gte: range.from, lte: range.to } }, _sum: { valueAmount: true } }),
  ]);
  if (ov.accounts.length === 0 && upcoming.length === 0) return null;

  const toAdvisorPost = (p: (typeof ov.posts)[number]) => ({ ...p, pillar: p.pillar?.name ?? null });
  const advice = growthAdvice({
    days: 7,
    posts: ov.posts.map(toAdvisorPost),
    prevPosts: ov.prevPosts.map(toAdvisorPost),
    bestTime: best.status === "ok" ? (best.recommendations[0] ?? null) : null,
    formatLabel: (f) => FORMAT_LABELS[f as Format] ?? f,
  });
  const day = { day: "numeric", month: "short", timeZone } as const;
  return {
    periodLabel: `${new Intl.DateTimeFormat("en-IN", day).format(range.from)} – ${new Intl.DateTimeFormat("en-IN", day).format(range.to)}`,
    isDemo: ov.hasDemo,
    kpis: {
      posts: ov.totals.posts,
      postsPrev: ov.totals.postsPrev,
      reach: ov.totals.reach,
      reachChange: ov.totals.reachChange,
      engagementRate: ov.totals.engagementRate,
      engagementRateChange: ov.totals.engagementRateChange,
      followerChange: ov.totals.followerChange,
      clicks: ov.totals.clicks,
      clicksChange: ov.totals.clicksChange,
      leads,
      leadsPrev,
      wonRevenue: won._sum.valueAmount ?? 0,
    },
    advisor: { headline: advice.headline, suggestion: advice.suggestion },
    upcoming: upcoming.map((u) => ({
      when: formatInZone(u.scheduledAt!, timeZone, { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }),
      platform: u.socialAccount ? getPlatform(u.socialAccount.platform).name : "No account",
      title: u.title || u.hook || "Untitled post",
    })),
  };
}

/**
 * Sends the weekly digest to every active, verified member who hasn't turned it off and hasn't
 * received one in the last 6 days. Workspaces with a lapsed plan or nothing to report are skipped.
 * A workspace whose digest can't be built (a stored zone Intl can't read, say) is logged and its
 * members counted as failed; the other workspaces still get theirs, and the next run tries it again.
 */
export async function sendWeeklyDigests(now = new Date()) {
  const members = await db.workspaceMember.findMany({
    where: {
      status: "active",
      weeklyDigest: true,
      OR: [{ lastDigestSentAt: null }, { lastDigestSentAt: { lt: new Date(now.getTime() - MIN_GAP_MS) } }],
      user: { emailVerifiedAt: { not: null } },
    },
    include: { user: { select: { email: true, name: true } }, workspace: { select: { id: true, name: true, timezone: true } } },
  });
  const byWorkspace = new Map<string, typeof members>();
  for (const m of members) byWorkspace.set(m.workspaceId, [...(byWorkspace.get(m.workspaceId) ?? []), m]);

  const summary = { workspaces: 0, sent: 0, skipped: 0, failed: 0 };
  for (const [workspaceId, group] of byWorkspace) {
    const ws = group[0]!.workspace;
    let data: Awaited<ReturnType<typeof workspaceDigestData>>;
    try {
      const ent = await getEntitlements(workspaceId);
      data = ent.readOnly ? null : await workspaceDigestData(workspaceId, ws.timezone, now);
    } catch (err) {
      // Its members aren't marked as sent, so they're tried again next run.
      console.error("[digest] couldn't build the digest", workspaceId, err instanceof Error ? err.message : err);
      summary.failed += group.length;
      continue;
    }
    if (!data) {
      summary.skipped += group.length;
      continue;
    }
    summary.workspaces++;
    for (const m of group) {
      const { subject, text } = composeDigest({
        ...data,
        userName: m.user.name,
        workspaceName: ws.name,
        links: {
          dashboard: appUrl("/app"),
          calendar: appUrl("/app/calendar"),
          settings: appUrl("/app/settings?tab=profile"),
          unsubscribe: unsubscribeUrl(m.id),
        },
      });
      try {
        await sendEmail(m.user.email, subject, text);
        await db.workspaceMember.update({ where: { id: m.id }, data: { lastDigestSentAt: now } });
        summary.sent++;
      } catch (err) {
        console.error("[digest] send failed", m.id, err instanceof Error ? err.message : err);
        summary.failed++;
      }
    }
  }
  return summary;
}
