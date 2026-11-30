import "server-only";
import { db } from "@/lib/db";
import { sendEmail, appUrl } from "@/lib/mailer";
import { signValue } from "@/lib/crypto";
import { overview, previousRange, rangeOfDays, bestTimeFor } from "@/lib/analytics/queries";
import { growthAdvice } from "@/lib/analytics/advisor";
import { getEntitlements } from "@/lib/billing/entitlements";
import { FORMAT_LABELS, getPlatform, type Format } from "@/lib/platforms";
import { addDaysKey, dayKey, formatInZone, zonedWallTimeToUtc } from "@/lib/time";
import { composeDigest } from "@/lib/digest/compose";

export const UNSUBSCRIBE_PURPOSE = "digest-unsubscribe";

export function unsubscribeUrl(memberId: string) {
  return appUrl(`/unsubscribe?m=${encodeURIComponent(memberId)}&t=${signValue(UNSUBSCRIBE_PURPOSE, memberId)}`);
}

/**
 * The digest's week for a workspace, in its own zone: weeks run Monday to Sunday on the workspace's
 * calendar, and the digest covers the last one that has finished there. It is due on the workspace's
 * Monday, and still on its Tuesday in case Monday's run failed; never later, so a late "last week" email
 * can't turn up mid-week. `weekStart` is the local midnight this week began: a member sent a digest since
 * then already has this week's.
 */
export function digestWeek(timeZone: string, now: Date) {
  const today = dayKey(now, timeZone);
  const sinceMonday = (new Date(`${today}T12:00:00Z`).getUTCDay() + 6) % 7;
  const thisMonday = addDaysKey(today, -sinceMonday);
  return {
    due: sinceMonday <= 1,
    weekStart: zonedWallTimeToUtc(`${thisMonday}T00:00`, timeZone),
    nextWeekStart: zonedWallTimeToUtc(`${addDaysKey(thisMonday, 7)}T00:00`, timeZone),
    /** Last week: the workspace's Monday 00:00 to the next Monday 00:00, seven of its own days. */
    range: rangeOfDays(addDaysKey(thisMonday, -7), 7, timeZone),
  };
}

const dayLabel = (day: string) => new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));

/** Builds the digest for one workspace, or null when there's nothing worth sending yet. */
async function workspaceDigestData(workspaceId: string, timeZone: string, now: Date, week: ReturnType<typeof digestWeek>) {
  const range = week.range;
  const before = previousRange(range);
  const [ov, best, upcoming, leads, leadsPrev, won] = await Promise.all([
    overview(workspaceId, range),
    bestTimeFor(workspaceId, { timeZone }),
    db.contentItem.findMany({
      // What's still to come this week on the workspace's calendar.
      where: { workspaceId, status: { in: ["scheduled", "approved"] }, scheduledAt: { gte: now, lt: week.nextWeekStart } },
      include: { socialAccount: { select: { platform: true } } },
      orderBy: { scheduledAt: "asc" },
      take: 10,
    }),
    db.lead.count({ where: { workspaceId, createdAt: { gte: range.from, lt: range.to } } }),
    db.lead.count({ where: { workspaceId, createdAt: { gte: before.from, lt: before.to } } }),
    db.lead.aggregate({ where: { workspaceId, status: "won", updatedAt: { gte: range.from, lt: range.to } }, _sum: { valueAmount: true } }),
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
  return {
    periodLabel: `${dayLabel(range.fromDay)} – ${dayLabel(range.toDay)}`,
    isDemo: ov.hasDemo,
    kpis: {
      posts: ov.totals.posts,
      postsPrev: ov.totals.postsPrev,
      reach: ov.totals.reach,
      reachLabel: ov.labels.reach,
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
 * Sends the weekly digest to every active, verified member who hasn't turned it off, once the week has
 * turned over in their workspace's own zone (see digestWeek) and they haven't had this week's yet. Meant
 * to run once a day: each run sends to the workspaces whose Monday it now is, so a retry or a second run
 * never sends twice. Workspaces with a lapsed plan or nothing to report are skipped.
 * A workspace whose digest can't be built (a stored zone Intl can't read, say) is logged and its
 * members counted as failed; the other workspaces still get theirs, and the next run tries it again.
 */
export async function sendWeeklyDigests(now = new Date()) {
  const members = await db.workspaceMember.findMany({
    where: { status: "active", weeklyDigest: true, user: { emailVerifiedAt: { not: null } } },
    include: { user: { select: { email: true, name: true } }, workspace: { select: { id: true, name: true, timezone: true } } },
  });
  const byWorkspace = new Map<string, typeof members>();
  for (const m of members) byWorkspace.set(m.workspaceId, [...(byWorkspace.get(m.workspaceId) ?? []), m]);

  const summary = { workspaces: 0, sent: 0, skipped: 0, failed: 0, notDue: 0 };
  for (const [workspaceId, all] of byWorkspace) {
    const ws = all[0]!.workspace;
    let group = all;
    let data: Awaited<ReturnType<typeof workspaceDigestData>>;
    try {
      const week = digestWeek(ws.timezone, now);
      group = week.due ? all.filter((m) => !m.lastDigestSentAt || m.lastDigestSentAt < week.weekStart) : [];
      summary.notDue += all.length - group.length;
      if (!group.length) continue;
      const ent = await getEntitlements(workspaceId);
      data = ent.readOnly ? null : await workspaceDigestData(workspaceId, ws.timezone, now, week);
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
