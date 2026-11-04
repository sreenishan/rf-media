import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { campaignAlerts, type CampaignActivity } from "@/lib/alerts";
import { runCampaignAlerts } from "@/lib/alerts-run";

const DAY = 86400_000;
const now = new Date("2026-11-10T06:00:00Z");
const base: CampaignActivity = {
  id: "c1", name: "Diwali offer", status: "active",
  clicksThisWeek: 30, clicksLastWeek: 32, leadsThisWeek: 5, leadsLastWeek: 6,
  links: [{ id: "l1", label: "Bio link", createdAt: new Date(now.getTime() - 20 * DAY), clicksLast7Days: 30, totalClicks: 120 }],
};

describe("campaign alert rules", () => {
  it("stays quiet when nothing changed much", () => {
    expect(campaignAlerts([base], now)).toEqual([]);
  });

  it("flags clicks and leads that halved week over week", () => {
    const out = campaignAlerts([{ ...base, clicksThisWeek: 10, clicksLastWeek: 25, leadsThisWeek: 1, leadsLastWeek: 5 }], now);
    expect(out.map((a) => a.kind)).toEqual(["clicks_drop", "leads_drop"]);
    expect(out[0]!.title).toBe("Link clicks on “Diwali offer” fell 60%");
    expect(out[0]!.body).toMatch(/^10 clicks in the last 7 days, down from 25/);
  });

  it("ignores drops from small numbers", () => {
    expect(campaignAlerts([{ ...base, clicksThisWeek: 1, clicksLastWeek: 6, leadsThisWeek: 0, leadsLastWeek: 3 }], now)).toEqual([]);
  });

  it("flags week-old links with no clicks, only on active campaigns", () => {
    const idle = { ...base, links: [{ id: "l2", label: "Story link", createdAt: new Date(now.getTime() - 9 * DAY), clicksLast7Days: 0, totalClicks: 0 }] };
    expect(campaignAlerts([idle], now).map((a) => a.kind)).toEqual(["link_idle"]);
    expect(campaignAlerts([idle], now)[0]!.body).toMatch(/hasn't been clicked since it was created/);
    expect(campaignAlerts([{ ...idle, status: "planned" }], now)).toEqual([]);
    const fresh = { ...base, links: [{ ...idle.links[0]!, createdAt: new Date(now.getTime() - 3 * DAY) }] };
    expect(campaignAlerts([fresh], now)).toEqual([]);
  });

  it("skips archived and completed campaigns", () => {
    const dropped = { ...base, clicksThisWeek: 0, clicksLastWeek: 50 };
    expect(campaignAlerts([{ ...dropped, status: "completed" }, { ...dropped, status: "archived" }], now)).toEqual([]);
  });
});

describe("campaign alerts (database)", () => {
  let workspaceId: string;
  let ownerId: string;
  let editorId: string;

  beforeAll(async () => {
    const stamp = Date.now();
    const owner = await db.user.create({ data: { email: `alert-owner-${stamp}@alerts.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
    const editor = await db.user.create({ data: { email: `alert-editor-${stamp}@alerts.test`, name: "Editor", passwordHash: "x", emailVerifiedAt: new Date() } });
    ownerId = owner.id;
    editorId = editor.id;
    const ws = await db.workspace.create({ data: { name: "Alert Bakery", ownerUserId: owner.id } });
    workspaceId = ws.id;
    await db.workspaceMember.createMany({ data: [{ workspaceId, userId: owner.id, role: "owner" }, { workspaceId, userId: editor.id, role: "editor" }] });
    const start = new Date();
    await db.subscription.create({ data: { workspaceId, planId: "growth", status: "trialing", currentPeriodStart: start, currentPeriodEnd: new Date(start.getTime() + 14 * DAY) } });
    const campaign = await db.campaign.create({ data: { workspaceId, name: "Launch week", status: "active" } });
    const link = await db.trackedLink.create({
      data: { workspaceId, campaignId: campaign.id, label: "Bio link", destinationUrl: "https://example.com", trackingCode: `al${stamp}`.slice(0, 12), createdAt: new Date(Date.now() - 20 * DAY), clickCount: 22 },
    });
    // 20 clicks 8–13 days ago, 2 in the last week: an 90% drop.
    const clicks = [
      ...Array.from({ length: 20 }, (_, i) => ({ trackedLinkId: link.id, occurredAt: new Date(Date.now() - (8 + (i % 5)) * DAY) })),
      ...Array.from({ length: 2 }, () => ({ trackedLinkId: link.id, occurredAt: new Date(Date.now() - 2 * DAY) })),
    ];
    await db.linkClick.createMany({ data: clicks });
  });

  it("notifies campaign managers once, not editors, and doesn't repeat within a week", async () => {
    await runCampaignAlerts();
    const ownerNotes = await db.notification.findMany({ where: { workspaceId, userId: ownerId, type: "campaign_alert" } });
    expect(ownerNotes).toHaveLength(1);
    expect(ownerNotes[0]!.title).toBe("Link clicks on “Launch week” fell 90%");
    expect(ownerNotes[0]!.link).toMatch(/^\/app\/campaigns\?c=.+&alert=clicks_drop$/);
    expect(await db.notification.count({ where: { workspaceId, userId: editorId, type: "campaign_alert" } })).toBe(0);

    await runCampaignAlerts();
    expect(await db.notification.count({ where: { workspaceId, userId: ownerId, type: "campaign_alert" } })).toBe(1);
  });
});
