/**
 * Campaign alerts (pure rules). Flags a sharp week-over-week drop in a campaign's link clicks or
 * leads, and tracked links on active campaigns that nobody has clicked for a week. Minimum volumes
 * stop small numbers (3 → 1 clicks) from raising alarms.
 */
export type AlertKind = "clicks_drop" | "leads_drop" | "link_idle";
export type CampaignAlert = { kind: AlertKind; campaignId: string; linkId?: string; title: string; body: string };

export type CampaignActivity = {
  id: string;
  name: string;
  status: string;
  clicksThisWeek: number;
  clicksLastWeek: number;
  leadsThisWeek: number;
  leadsLastWeek: number;
  links: { id: string; label: string; createdAt: Date; clicksLast7Days: number; totalClicks: number }[];
};

export const DROP_THRESHOLD = 0.5;
/** Last week's volume needed before a drop is worth an alert. */
export const MIN_CLICKS_FOR_DROP = 10;
export const MIN_LEADS_FOR_DROP = 4;
const DAY = 86400_000;

const pctDrop = (now: number, before: number) => Math.round((1 - now / before) * 100);

export function campaignAlerts(campaigns: CampaignActivity[], now = new Date()): CampaignAlert[] {
  const out: CampaignAlert[] = [];
  for (const c of campaigns) {
    if (c.status === "archived" || c.status === "completed") continue;

    if (c.clicksLastWeek >= MIN_CLICKS_FOR_DROP && c.clicksThisWeek <= c.clicksLastWeek * DROP_THRESHOLD) {
      out.push({
        kind: "clicks_drop",
        campaignId: c.id,
        title: `Link clicks on “${c.name}” fell ${pctDrop(c.clicksThisWeek, c.clicksLastWeek)}%`,
        body: `${c.clicksThisWeek} clicks in the last 7 days, down from ${c.clicksLastWeek} the week before. Check the links are still in your bio and recent posts.`,
      });
    }
    if (c.leadsLastWeek >= MIN_LEADS_FOR_DROP && c.leadsThisWeek <= c.leadsLastWeek * DROP_THRESHOLD) {
      out.push({
        kind: "leads_drop",
        campaignId: c.id,
        title: `Leads from “${c.name}” fell ${pctDrop(c.leadsThisWeek, c.leadsLastWeek)}%`,
        body: `${c.leadsThisWeek} leads in the last 7 days, down from ${c.leadsLastWeek} the week before. A fresh lead-focused post or offer may help.`,
      });
    }

    // Idle links only matter while the campaign is running, and only once a link is a week old.
    if (c.status !== "active") continue;
    for (const l of c.links) {
      if (l.clicksLast7Days > 0 || now.getTime() - l.createdAt.getTime() < 7 * DAY) continue;
      out.push({
        kind: "link_idle",
        campaignId: c.id,
        linkId: l.id,
        title: `“${l.label}” had no clicks this week`,
        body:
          l.totalClicks > 0
            ? `This tracked link in “${c.name}” got ${l.totalClicks} clicks before but none in the last 7 days. Is it still in your bio or posts?`
            : `This tracked link in “${c.name}” hasn't been clicked since it was created. Make sure it's in your bio or a post.`,
      });
    }
  }
  return out;
}

/** Where an alert links to; also identifies it, so the same alert isn't sent twice in a week. */
export function alertLink(a: CampaignAlert) {
  return `/app/campaigns?c=${a.campaignId}&alert=${a.kind}${a.linkId ? `-${a.linkId}` : ""}`;
}
