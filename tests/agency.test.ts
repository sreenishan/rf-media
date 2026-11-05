import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { attentionItems, sortByAttention, type WorkspaceSummary } from "@/lib/agency";
import { workspaceSummaries } from "@/lib/agency-data";

const base: WorkspaceSummary = {
  id: "w1", name: "Bloom Café", role: "owner", planName: "Growth", status: "active", trialDaysLeft: null, readOnly: false,
  accounts: 2, accountsNeedingReconnect: 0, isDemo: false,
  kpis: { posts: 12, reach: 9000, reachChange: 4, engagementRate: 6.1, engagementRateChange: 0.2 },
  scheduledNext7Days: 3, awaitingApproval: 0, failed: 0, leadsThisMonth: 2,
};

describe("agency overview: what needs attention", () => {
  it("is quiet for a healthy workspace", () => {
    expect(attentionItems(base)).toEqual([]);
  });

  it("lists problems most urgent first, each linking to where to fix it", () => {
    const items = attentionItems({ ...base, failed: 2, awaitingApproval: 1, accountsNeedingReconnect: 1, scheduledNext7Days: 0 });
    expect(items.map((i) => [i.level, i.text, i.href])).toEqual([
      ["danger", "2 posts failed to publish", "/app/publishing"],
      ["danger", "1 account needs reconnecting", "/app/accounts"],
      ["warning", "1 post waiting for approval", "/app/approvals"],
      ["info", "Nothing scheduled for the next 7 days", "/app/calendar"],
    ]);
  });

  it("warns about trials ending soon and inactive plans", () => {
    expect(attentionItems({ ...base, status: "trialing", trialDaysLeft: 2 }).map((i) => i.text)).toContain("Trial ends in 2 days");
    expect(attentionItems({ ...base, status: "trialing", trialDaysLeft: 9 }).map((i) => i.text)).not.toContain("Trial ends in 9 days");
    expect(attentionItems({ ...base, readOnly: true })[0]!.text).toBe("Plan inactive: publishing is paused");
  });

  it("sorts urgent workspaces first, then by name", () => {
    const list = [
      { ...base, id: "a", name: "Zeta" },
      { ...base, id: "b", name: "Alpha", awaitingApproval: 3 },
      { ...base, id: "c", name: "Mango", failed: 1 },
      { ...base, id: "d", name: "Beta" },
    ];
    expect(sortByAttention(list).map((s) => s.name)).toEqual(["Mango", "Alpha", "Beta", "Zeta"]);
  });
});

describe("agency overview: per-workspace permissions (database)", () => {
  let memberships: { workspaceId: string; role: string; workspace: { id: string; name: string } }[];

  beforeAll(async () => {
    const stamp = Date.now();
    const owner = await db.user.create({ data: { email: `agency-${stamp}@agency.test`, name: "Agency", passwordHash: "x", emailVerifiedAt: new Date() } });
    const own = await db.workspace.create({ data: { name: "Own brand", ownerUserId: owner.id } });
    const client = await db.workspace.create({ data: { name: "Client brand", ownerUserId: owner.id } });
    await db.contentItem.create({ data: { workspaceId: client.id, createdById: owner.id, title: "Needs review", status: "review" } });
    await db.contentItem.create({ data: { workspaceId: own.id, createdById: owner.id, title: "Needs review", status: "review" } });
    memberships = [
      { workspaceId: own.id, role: "owner", workspace: { id: own.id, name: own.name } },
      { workspaceId: client.id, role: "client", workspace: { id: client.id, name: client.name } },
    ];
  });

  it("shows numbers only where the role allows them", async () => {
    const [own, client] = await workspaceSummaries(memberships);
    expect(own!.kpis).not.toBeNull();
    expect(own!.awaitingApproval).toBe(1);
    expect(own!.leadsThisMonth).toBe(0);
    // The Client role can view analytics and approve content, but not see leads and revenue.
    expect(client!.kpis).not.toBeNull();
    expect(client!.awaitingApproval).toBe(1);
    expect(client!.leadsThisMonth).toBeNull();
  });
});
