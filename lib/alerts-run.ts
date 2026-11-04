import "server-only";
import { db } from "@/lib/db";
import { notify } from "@/lib/activity";
import { getEntitlements } from "@/lib/billing/entitlements";
import { alertLink, campaignAlerts, type CampaignActivity } from "@/lib/alerts";

/** Roles that can manage campaigns and leads (see lib/permissions.ts: revenue.manage). */
const ALERT_ROLES = ["owner", "admin", "analyst"];
const DAY = 86400_000;

/**
 * Checks every workspace's running campaigns and sends in-app alerts. Safe to run often: an alert
 * that was already sent in the last 7 days isn't sent again.
 */
export async function runCampaignAlerts(now = new Date()) {
  const weekAgo = new Date(now.getTime() - 7 * DAY);
  const twoWeeksAgo = new Date(now.getTime() - 14 * DAY);
  const campaigns = await db.campaign.findMany({
    where: { status: { in: ["planned", "active"] } },
    include: { trackedLinks: { select: { id: true, label: true, createdAt: true, clickCount: true } } },
  });
  const byWorkspace = new Map<string, typeof campaigns>();
  for (const c of campaigns) byWorkspace.set(c.workspaceId, [...(byWorkspace.get(c.workspaceId) ?? []), c]);

  let sent = 0;
  for (const [workspaceId, list] of byWorkspace) {
    const ent = await getEntitlements(workspaceId);
    if (!ent.has("campaigns")) continue;
    const linkIds = list.flatMap((c) => c.trackedLinks.map((l) => l.id));
    const [clicksThis, clicksLast, leads] = await Promise.all([
      db.linkClick.groupBy({ by: ["trackedLinkId"], where: { trackedLinkId: { in: linkIds }, occurredAt: { gte: weekAgo, lte: now } }, _count: { _all: true } }),
      db.linkClick.groupBy({ by: ["trackedLinkId"], where: { trackedLinkId: { in: linkIds }, occurredAt: { gte: twoWeeksAgo, lt: weekAgo } }, _count: { _all: true } }),
      db.lead.findMany({ where: { workspaceId, campaignId: { in: list.map((c) => c.id) }, createdAt: { gte: twoWeeksAgo, lte: now } }, select: { campaignId: true, createdAt: true } }),
    ]);
    const thisWeek = new Map(clicksThis.map((r) => [r.trackedLinkId, r._count._all]));
    const lastWeek = new Map(clicksLast.map((r) => [r.trackedLinkId, r._count._all]));
    const activity: CampaignActivity[] = list.map((c) => ({
      id: c.id,
      name: c.name,
      status: c.status,
      clicksThisWeek: c.trackedLinks.reduce((s, l) => s + (thisWeek.get(l.id) ?? 0), 0),
      clicksLastWeek: c.trackedLinks.reduce((s, l) => s + (lastWeek.get(l.id) ?? 0), 0),
      leadsThisWeek: leads.filter((l) => l.campaignId === c.id && l.createdAt >= weekAgo).length,
      leadsLastWeek: leads.filter((l) => l.campaignId === c.id && l.createdAt < weekAgo).length,
      links: c.trackedLinks.map((l) => ({ id: l.id, label: l.label, createdAt: l.createdAt, clicksLast7Days: thisWeek.get(l.id) ?? 0, totalClicks: l.clickCount })),
    }));

    for (const alert of campaignAlerts(activity, now)) {
      const link = alertLink(alert);
      const already = await db.notification.findFirst({ where: { workspaceId, type: "campaign_alert", link, createdAt: { gte: weekAgo } }, select: { id: true } });
      if (already) continue;
      await notify(workspaceId, { roles: ALERT_ROLES }, { type: "campaign_alert", title: alert.title, body: alert.body, link });
      sent++;
    }
  }
  return { alertsSent: sent };
}
