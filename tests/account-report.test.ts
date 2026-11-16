import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { toJson } from "@/lib/json";
import { gatherAccountFacts } from "@/lib/account-report-facts";
import { templateReport, verifyReport, type RawReport } from "@/lib/account-report";
import type { FactBlock } from "@/lib/assistant";

const blocks: FactBlock[] = [
  { id: "F1", title: "Account", href: "/app/accounts", lines: ["Instagram account \"Bloom\", status connected."] },
  { id: "F2", title: "Results, last 90 days", href: "/app/analytics", lines: ["Posts published: 24 (1.9 per week).", "Engagement rate across posts: 4.2%."] },
  { id: "F3", title: "Formats", href: "/app/analytics", lines: ["Carousel: 6.1% engagement across 8 posts.", "Single post: 3.0% engagement across 16 posts."] },
];

const raw = (over: Partial<RawReport> = {}): RawReport => ({
  overview: "Bloom posted 24 times with a 4.2% engagement rate.",
  brandIdentity: "A friendly neighbourhood café.",
  audience: "Local families.",
  whatWorks: [
    { point: "Carousels reach 6.1% engagement, about double single posts.", sources: ["F3"] },
    { point: "Reels get 9.8% engagement.", sources: ["F3"] },
  ],
  whatDoesnt: [{ point: "Single posts trail at 3.0%.", sources: ["F3", "F9"] }],
  recommendations: [
    { area: "formats", advice: "Test two carousels a week.", sources: ["f3"] },
    { area: "schedule", advice: "Industry data says 7 pm gets 35% more reach.", sources: [] },
  ],
  dataGaps: ["Analytics before the last 90 days aren't included."],
  ...over,
});

describe("AI account report checks", () => {
  it("keeps statements backed by the facts and drops ones with invented numbers", () => {
    const r = verifyReport(raw(), blocks);
    expect(r.overview).toContain("24 times");
    expect(r.whatWorks.map((p) => p.text)).toEqual(["Carousels reach 6.1% engagement, about double single posts."]);
    expect(r.recommendations.map((p) => p.area)).toEqual(["formats"]);
    expect(r.removed).toBe(2); // 9.8% reels, 35% industry claim
    expect(r.method).toBe("ai");
  });

  it("turns cited ids into links and ignores ids that don't exist", () => {
    const r = verifyReport(raw(), blocks);
    expect(r.whatDoesnt[0]!.sources).toEqual([{ id: "F3", title: "Formats", href: "/app/analytics" }]);
    expect(r.recommendations[0]!.sources.map((s) => s.id)).toEqual(["F3"]);
  });

  it("blanks an overview that invents numbers rather than showing it", () => {
    const r = verifyReport(raw({ overview: "Engagement grew 48% this quarter." }), blocks);
    expect(r.overview).toBe("");
  });

  it("builds a plainly labelled report from the facts when no AI is configured", () => {
    const r = templateReport([
      ...blocks,
      { id: "F4", title: "Latest audit findings (rule-based)", href: "/app/audit", lines: ["Audit score 62 out of 100.", "Strength: Consistent posting.", "Opportunity: Add a call to action."] },
    ]);
    expect(r.method).toBe("template");
    expect(r.whatWorks.map((p) => p.text)).toEqual(["Strength: Consistent posting."]);
    expect(r.whatDoesnt[0]!.sources[0]!.id).toBe("F4");
  });
});

describe("account report facts", () => {
  let workspaceId: string;
  let accountId: string;

  beforeAll(async () => {
    const user = await db.user.create({ data: { email: `report${Date.now()}@example.test`, name: "Reporter", passwordHash: "x", emailVerifiedAt: new Date() } });
    const ws = await db.workspace.create({ data: { name: "Report WS", ownerUserId: user.id } });
    workspaceId = ws.id;
    await db.brandProfile.create({ data: { workspaceId, businessName: "Bloom Café", audienceDescription: "Families nearby", productsServices: toJson(["Brunch"]) } });
    const acc = await db.socialAccount.create({ data: { workspaceId, platform: "instagram", platformAccountId: `report-${Date.now()}`, username: "bloom", displayName: "Bloom", lastSyncAt: new Date() } });
    accountId = acc.id;
    // Imported results: 12 posts and 30 days of account metrics.
    const day = 86400_000;
    await db.platformPost.createMany({
      data: Array.from({ length: 12 }, (_, i) => ({
        workspaceId,
        socialAccountId: acc.id,
        platformPostId: `p${i}`,
        format: i % 3 === 0 ? "reel" : i % 3 === 1 ? "carousel" : "post",
        caption: `Weekend brunch ${i} #brunch #cafe`,
        publishedAt: new Date(Date.now() - (i * 5 + 1) * day + (i % 4) * 3 * 3600_000),
        reach: 400 + i * 37,
        impressions: 600 + i * 41,
        likes: 30 + i * 3,
        comments: 2 + (i % 5),
        shares: i % 4,
        saves: i % 6,
      })),
    });
    await db.accountMetricDaily.createMany({
      data: Array.from({ length: 30 }, (_, i) => ({ workspaceId, socialAccountId: acc.id, date: new Date(Math.floor(Date.now() / day) * day - i * day), followers: 1000 + i * 3, reach: 300 + i * 5 })),
    });
  });

  it("describes the account's measured data and saves nothing", async () => {
    const before = await Promise.all([db.auditReport.count({ where: { workspaceId } }), db.recommendation.count({ where: { workspaceId } })]);
    const facts = await gatherAccountFacts(workspaceId, accountId);
    const titles = facts.map((f) => f.title);
    expect(titles).toEqual(expect.arrayContaining(["Account", "Brand profile", "Results, last 90 days", "Formats", "Best times to post", "Hashtags", "Latest audit findings (rule-based)"]));
    expect(facts.map((f) => f.id)).toEqual(facts.map((_, i) => `F${i + 1}`));
    expect(facts[0]!.lines.join(" ")).toMatch(/Analytics are imported from Instagram/);
    expect(facts.find((f) => f.title.startsWith("Results"))!.lines[0]).toMatch(/Posts published: \d+/);
    const after = await Promise.all([db.auditReport.count({ where: { workspaceId } }), db.recommendation.count({ where: { workspaceId } })]);
    expect(after).toEqual(before);
  });

  it("only uses data from the requested workspace", async () => {
    await expect(gatherAccountFacts("00000000-0000-0000-0000-000000000000", accountId)).rejects.toThrow();
  });
});
