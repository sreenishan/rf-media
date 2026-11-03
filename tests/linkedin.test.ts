import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { encryptSecret } from "@/lib/crypto";
import {
  backfillFollowers, buildPostBody, capabilitiesFromScopes, inferFormat, liDateRange, mapShareStats, memberEntityParam, metricTypeOf,
  parseDaily, parseProducts, plainCommentary, scopesForProducts, toLittleText,
} from "@/lib/integrations/linkedin-parse";
import { publishToLinkedIn, syncLinkedInAccount } from "@/lib/integrations/linkedin";
import { ensureAccessToken } from "@/lib/integrations/tokens";
import { enqueue } from "@/lib/jobs/queue";
import { runDueJobs } from "@/lib/jobs/runner";

/** Routes mocked fetch calls by URL substring. Each handler returns [status, body, headers?]. */
type Handler = (url: string, init?: RequestInit) => [number, unknown, Record<string, string>?];
function mockFetch(routes: [string, Handler][]) {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, init });
      const route = routes.find(([k]) => url.includes(k));
      if (!route) return new Response(JSON.stringify({ message: "unmocked" }), { status: 404 });
      const [status, body, headers] = route[1](url, init);
      return new Response(status === 204 || body === null ? null : JSON.stringify(body), { status, headers });
    }),
  );
  return calls;
}

afterEach(() => vi.unstubAllGlobals());

describe("LinkedIn request/response helpers", () => {
  it("requests only scopes for approved products and derives capabilities", () => {
    expect(parseProducts(undefined)).toEqual(["share"]);
    expect(parseProducts("community,bogus")).toEqual(["share", "community"]);
    const scopes = scopesForProducts(parseProducts("share,member_analytics")).map((s) => s.scope);
    expect(scopes).toContain("w_member_social");
    expect(scopes).toContain("r_member_postAnalytics");
    expect(scopes).not.toContain("rw_organization_admin");
    expect(capabilitiesFromScopes(["w_member_social"])).toMatchObject({ publishMember: true, memberAnalytics: false, organizations: false });
  });

  it("authorize URL requests exactly the self-serve scopes by default", async () => {
    const { buildAuthorizeUrl } = await import("@/lib/integrations/oauth");
    const url = new URL(buildAuthorizeUrl("linkedin", "state123"));
    expect(url.origin + url.pathname).toBe("https://www.linkedin.com/oauth/v2/authorization");
    expect(url.searchParams.get("scope")).toBe("openid profile email w_member_social");
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:3000/api/oauth/linkedin/callback");
    expect(url.searchParams.get("state")).toBe("state123");
  });

  it("builds Rest.li parameters", () => {
    expect(liDateRange(new Date("2026-05-04T00:00:00Z"), new Date("2026-05-06T00:00:00Z"))).toBe("(start:(day:4,month:5,year:2026),end:(day:6,month:5,year:2026))");
    expect(memberEntityParam("urn:li:ugcPost:123")).toBe("(ugc:urn%3Ali%3AugcPost%3A123)");
    expect(memberEntityParam("urn:li:share:9")).toBe("(share:urn%3Ali%3Ashare%3A9)");
  });

  it("parses both metricType shapes (pre- and post-202605) and daily elements", () => {
    expect(metricTypeOf({ metricType: "REACTION" })).toBe("REACTION");
    expect(metricTypeOf({ metricType: { "com.linkedin.adsexternalapi.memberanalytics.v1.CreatorPostAnalyticsMetricTypeV1": "REACTION" } })).toBe("REACTION");
    const daily = parseDaily([
      { count: 10, dateRange: { start: { year: 2026, month: 5, day: 4 }, end: { year: 2026, month: 5, day: 5 } } },
      { count: 20, dateRange: { start: { year: 2026, month: 5, day: 5 }, end: { year: 2026, month: 5, day: 6 } } },
    ]);
    expect(daily).toEqual({ "2026-05-04": 10, "2026-05-05": 20 });
  });

  it("maps share statistics and post formats; clamps negative organic likes", () => {
    expect(mapShareStats({ impressionCount: 500, uniqueImpressionsCount: 300, likeCount: -2, commentCount: 3, shareCount: 1, clickCount: 9 })).toEqual({
      impressions: 500, reach: 300, likes: 0, comments: 3, shares: 1, clicks: 9,
    });
    expect(mapShareStats({ impressionCount: 5 }).reach).toBeNull();
    expect(inferFormat({ id: "x", content: { media: { id: "urn:li:video:1" } } })).toBe("video");
    expect(inferFormat({ id: "x", content: { multiImage: {} } })).toBe("carousel");
    expect(inferFormat({ id: "x" })).toBe("post");
  });

  it("escapes and unescapes LinkedIn's little text format", () => {
    expect(toLittleText("Open (9am-5pm) | Book @ reception")).toBe("Open \\(9am-5pm\\) \\| Book \\@ reception");
    expect(plainCommentary("Follow best practices {hashtag|\\#|coding}")).toBe("Follow best practices #coding");
    const body = buildPostBody({ author: "urn:li:person:abc", text: "Hi", images: [{ urn: "urn:li:image:1" }, { urn: "urn:li:image:2" }] });
    expect(body.content).toEqual({ multiImage: { images: [{ id: "urn:li:image:1" }, { id: "urn:li:image:2" }] } });
  });

  it("reconstructs follower history from today's total and daily gains", () => {
    expect(backfillFollowers(110, { "2026-01-02": 4, "2026-01-03": 6 }, ["2026-01-01", "2026-01-02", "2026-01-03"])).toEqual({
      "2026-01-03": 110, "2026-01-02": 104, "2026-01-01": 100,
    });
  });
});

let workspaceId: string;
let userId: string;

async function linkedInAccount(over: Partial<{ accountType: string; scopes: string[]; platformAccountId: string; tokenExpiresAt: Date | null; refresh: string | null }> = {}) {
  return db.socialAccount.create({
    data: {
      workspaceId,
      platform: "linkedin",
      platformAccountId: over.platformAccountId ?? `p${Math.random().toString(36).slice(2, 8)}`,
      username: "acme",
      displayName: "Acme",
      accountType: over.accountType ?? "member",
      grantedScopes: JSON.stringify(over.scopes ?? ["openid", "profile", "w_member_social"]),
      encryptedAccessToken: encryptSecret("li-token"),
      encryptedRefreshToken: over.refresh ? encryptSecret(over.refresh) : null,
      tokenExpiresAt: over.tokenExpiresAt === undefined ? new Date(Date.now() + 50 * 86400_000) : over.tokenExpiresAt,
    },
  });
}

beforeAll(async () => {
  const user = await db.user.create({ data: { email: `li${Date.now()}@example.test`, name: "LI Tester", passwordHash: "x", emailVerifiedAt: new Date() } });
  userId = user.id;
  const ws = await db.workspace.create({ data: { name: "LI WS", ownerUserId: user.id } });
  workspaceId = ws.id;
  await db.workspaceMember.create({ data: { workspaceId, userId, role: "owner" } });
});

describe("LinkedIn analytics sync", () => {
  it("does not call the API without analytics permission and says why", async () => {
    const account = await linkedInAccount();
    const calls = mockFetch([]);
    const r = await syncLinkedInAccount(account, "li-token");
    expect(calls).toHaveLength(0);
    expect(r.note).toMatch(/r_member_postAnalytics/);
  });

  it("imports member daily totals and per-post stats for posts published here", async () => {
    const account = await linkedInAccount({ scopes: ["w_member_social", "r_member_postAnalytics"] });
    await db.contentItem.create({
      data: { workspaceId, createdById: userId, socialAccountId: account.id, caption: "Hello", status: "published", publishedAt: new Date(), platformPostId: "urn:li:share:777" },
    });
    const day = (y: number, m: number, d: number, count: number) => ({ count, metricType: "IMPRESSION", dateRange: { start: { year: y, month: m, day: d }, end: { year: y, month: m, day: d + 1 } } });
    const calls = mockFetch([
      ["q=me&queryType=IMPRESSION", () => [200, { elements: [day(2026, 10, 1, 100), day(2026, 10, 2, 150)] }]],
      ["q=me&queryType=REACTION", () => [200, { elements: [day(2026, 10, 1, 5)] }]],
      ["q=me&queryType=COMMENT", () => [200, { elements: [day(2026, 10, 1, 2)] }]],
      ["q=me&queryType=RESHARE", () => [200, { elements: [] }]],
      ["q=entity", (url) => {
        const metric = new URL(url).searchParams.get("queryType")!;
        const counts: Record<string, number> = { IMPRESSION: 900, MEMBERS_REACHED: 600, REACTION: 30, COMMENT: 4, RESHARE: 2 };
        return [200, { elements: [{ count: counts[metric], metricType: metric }] }];
      }],
    ]);
    const r = await syncLinkedInAccount(account, "li-token");
    expect(r.days).toBe(2);
    expect(r.posts).toBe(1);
    expect(calls.every((c) => (c.init?.headers as Record<string, string>)["Linkedin-Version"] === "202610")).toBe(true);
    const d1 = await db.accountMetricDaily.findFirstOrThrow({ where: { socialAccountId: account.id, date: new Date("2026-10-01T00:00:00Z") } });
    expect(d1).toMatchObject({ impressions: 100, engagements: 7, reach: null, source: "platform" });
    const post = await db.platformPost.findFirstOrThrow({ where: { socialAccountId: account.id } });
    expect(post).toMatchObject({ platformPostId: "urn:li:share:777", impressions: 900, reach: 600, likes: 30, comments: 4, shares: 2 });
  });

  it("imports Company Page posts, per-post stats, daily stats and follower history", async () => {
    const account = await linkedInAccount({ accountType: "organization", platformAccountId: "2414183", scopes: ["rw_organization_admin", "r_organization_social", "w_organization_social"] });
    const now = Date.now();
    const midnight = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate());
    mockFetch([
      ["organizationalEntityShareStatistics", (url) =>
        url.includes("timeIntervals=")
          ? [200, { elements: [{ timeRange: { start: midnight - 2 * 86400_000, end: midnight - 86400_000 }, totalShareStatistics: { impressionCount: 300, uniqueImpressionsCount: 200, likeCount: 10, commentCount: 2, shareCount: 1, clickCount: 7 } }] }]
          : [200, { elements: [{ share: "urn:li:share:1", totalShareStatistics: { impressionCount: 1000, uniqueImpressionsCount: 700, likeCount: 40, commentCount: 5, shareCount: 3, clickCount: 12 } }] }]],
      ["networkSizes", () => [200, { firstDegreeSize: 5000 }]],
      ["organizationalEntityFollowerStatistics", () => [200, { elements: [{ timeRange: { start: midnight - 86400_000 }, followerGains: { organicFollowerGain: 12, paidFollowerGain: 0 } }] }]],
      ["/rest/posts?author=", () => [200, { elements: [
        { id: "urn:li:share:1", lifecycleState: "PUBLISHED", commentary: "Big news {hashtag|\\#|launch}", createdAt: now - 86400_000, publishedAt: now - 86400_000, content: { media: { id: "urn:li:image:9" } } },
        { id: "urn:li:share:2", lifecycleState: "PUBLISHED", commentary: "Quiet post", createdAt: now - 2 * 86400_000, publishedAt: now - 2 * 86400_000 },
        { id: "urn:li:share:3", lifecycleState: "DRAFT", createdAt: now },
      ] }]],
    ]);
    const r = await syncLinkedInAccount(account, "li-token");
    expect(r.posts).toBe(2);
    const p1 = await db.platformPost.findFirstOrThrow({ where: { socialAccountId: account.id, platformPostId: "urn:li:share:1" } });
    expect(p1).toMatchObject({ caption: "Big news #launch", impressions: 1000, reach: 700, likes: 40, linkClicks: 12, format: "post" });
    // Posts absent from the stats response had no activity — recorded as zero, not skipped.
    const p2 = await db.platformPost.findFirstOrThrow({ where: { socialAccountId: account.id, platformPostId: "urn:li:share:2" } });
    expect(p2.impressions).toBe(0);
    const rows = await db.accountMetricDaily.findMany({ where: { socialAccountId: account.id }, orderBy: { date: "asc" } });
    const last = rows[rows.length - 1]!;
    expect(last.followers).toBe(5000);
    const twoDaysAgo = rows.find((x) => x.date.getTime() === midnight - 2 * 86400_000)!;
    expect(twoDaysAgo).toMatchObject({ impressions: 300, reach: 200, engagements: 13, linkClicks: 7, followers: 4988 });
  });
});

describe("LinkedIn publishing", () => {
  it("publishes as the member and returns the platform-confirmed URN", async () => {
    const account = await linkedInAccount({ platformAccountId: "abc123" });
    const calls = mockFetch([["/rest/posts", () => [201, null, { "x-restli-id": "urn:li:share:555" }]]]);
    const r = await publishToLinkedIn({ account, token: "li-token", text: "Hello (world)", media: [] });
    expect(r.urn).toBe("urn:li:share:555");
    const body = JSON.parse(String(calls[0]!.init!.body));
    expect(body).toMatchObject({ author: "urn:li:person:abc123", commentary: "Hello \\(world\\)", lifecycleState: "PUBLISHED", visibility: "PUBLIC" });
  });

  it("refuses without the publish permission, and treats unconfirmed posts as non-retryable", async () => {
    const noPublish = await linkedInAccount({ scopes: ["openid", "profile"] });
    await expect(publishToLinkedIn({ account: noPublish, token: "t", text: "x", media: [] })).rejects.toMatchObject({ kind: "permission" });

    const account = await linkedInAccount();
    mockFetch([["/rest/posts", () => [201, null]]]);
    await expect(publishToLinkedIn({ account, token: "t", text: "x", media: [] })).rejects.toMatchObject({ retryable: false });

    mockFetch([["/rest/posts", () => [503, { message: "busy" }]]]);
    await expect(publishToLinkedIn({ account, token: "t", text: "x", media: [] })).rejects.toMatchObject({ retryable: true });

    vi.stubGlobal("fetch", vi.fn(async () => { throw new DOMException("timeout", "TimeoutError"); }));
    await expect(publishToLinkedIn({ account, token: "t", text: "x", media: [] })).rejects.toMatchObject({ retryable: false, message: expect.stringMatching(/before retrying/) });
  });

  it("publishes a scheduled post end-to-end through the job runner and records the URN", async () => {
    const account = await linkedInAccount({ platformAccountId: "runner1" });
    const when = new Date(Date.now() - 1000);
    const item = await db.contentItem.create({
      data: { workspaceId, createdById: userId, socialAccountId: account.id, caption: "Launch day", hashtags: '["launch"]', format: "post", status: "scheduled", scheduledAt: when },
    });
    const calls = mockFetch([["/rest/posts", () => [201, null, { "x-restli-id": "urn:li:share:999" }]]]);
    await enqueue("publish_content", `publish:${item.id}:${when.toISOString()}`, { contentId: item.id, scheduledAt: when.toISOString() });
    await runDueJobs();
    const after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after).toMatchObject({ status: "published", platformPostId: "urn:li:share:999", publishedUrl: "https://www.linkedin.com/feed/update/urn:li:share:999/" });
    expect(JSON.parse(String(calls[0]!.init!.body)).commentary).toBe("Launch day\n\n#launch");
  });

  it("expires accounts that can't be refreshed and blocks publishing with an explanation", async () => {
    const account = await linkedInAccount({ tokenExpiresAt: new Date(Date.now() - 1000) });
    await expect(ensureAccessToken(account)).rejects.toThrow(/expired/i);
    const after = await db.socialAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(after.connectionStatus).toBe("expired");
  });

  it("refreshes tokens when a refresh token exists", async () => {
    const account = await linkedInAccount({ tokenExpiresAt: new Date(Date.now() + 60_000), refresh: "r-token" });
    mockFetch([["oauth/v2/accessToken", () => [200, { access_token: "new-token", expires_in: 5184000, refresh_token: "r2" }]]]);
    expect(await ensureAccessToken(account)).toBe("new-token");
    const after = await db.socialAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(after.tokenExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 50 * 86400_000);
  });
});
