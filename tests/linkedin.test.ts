import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { SocialAccount } from "@prisma/client";
import { db } from "@/lib/db";
import { encryptSecret } from "@/lib/crypto";
import {
  backfillFollowers, buildPostBody, capabilitiesFromScopes, duplicateOf, inferFormat, liDateRange, mapShareStats, memberEntityParam, metricTypeOf,
  parseDaily, parseLiPublishState, parseProducts, plainCommentary, scopesForProducts, toLittleText, type LiPublishState,
} from "@/lib/integrations/linkedin-parse";
import { publishToLinkedIn, syncLinkedInAccount, type LinkedInPublishInput, type LiTimeLimits } from "@/lib/integrations/linkedin";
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

  describe("follower history survives a sync that gets no follower numbers", () => {
    const midnight = () => Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate());
    const DAY = 86400_000;
    const pageStats: [string, Handler] = ["organizationalEntityShareStatistics", () => [200, { elements: [
      { timeRange: { start: midnight() - 2 * DAY }, totalShareStatistics: { impressionCount: 300, likeCount: 10 } },
      { timeRange: { start: midnight() - DAY }, totalShareStatistics: { impressionCount: 400, likeCount: 4 } },
    ] }]];
    const gains = (n: number): [string, Handler] => ["organizationalEntityFollowerStatistics", () => [200, { elements: [{ timeRange: { start: midnight() - DAY }, followerGains: { organicFollowerGain: n, paidFollowerGain: 0 } }] }]];
    const followersByDay = async (accountId: string) =>
      Object.fromEntries((await db.accountMetricDaily.findMany({ where: { socialAccountId: accountId } })).map((r) => [(midnight() - r.date.getTime()) / DAY, r.followers]));

    /** A Page whose first sync saved 90 days of followers: 5,000 yesterday, 4,988 on the days before. */
    async function syncedPage() {
      const account = await linkedInAccount({ accountType: "organization", scopes: ["rw_organization_admin"] });
      mockFetch([pageStats, ["networkSizes", () => [200, { firstDegreeSize: 5000 }]], gains(12)]);
      expect((await syncLinkedInAccount(account, "li-token")).note).toBe("Per-post results need r_organization_social.");
      const saved = await followersByDay(account.id);
      expect(Object.keys(saved)).toHaveLength(90);
      expect([saved[1], saved[2], saved[90]]).toEqual([5000, 4988, 4988]);
      return { account, saved };
    }

    it("keeps every saved day when the follower total can't be fetched (an error, or an answer without it)", async () => {
      for (const answer of [[500, { message: "boom" }], [200, {}]] as [number, unknown][]) {
        const { account, saved } = await syncedPage();
        mockFetch([pageStats, ["networkSizes", () => answer], gains(3)]);
        const r = await syncLinkedInAccount(account, "li-token");
        expect(r.note).toMatch(/follower numbers[\s\S]*earlier ones are kept/);
        expect(await followersByDay(account.id)).toEqual(saved);
        // The rest of the sync still went through, on the same rows.
        const yesterday = await db.accountMetricDaily.findFirstOrThrow({ where: { socialAccountId: account.id, date: new Date(midnight() - DAY) } });
        expect(yesterday).toMatchObject({ impressions: 400, engagements: 4, followers: 5000 });
      }
    });

    it("updates only the latest day when the daily gains are missing (an error, or an empty answer), not a flat line over the history", async () => {
      for (const answer of [[503, { message: "busy" }], [200, { elements: [] }]] as [number, unknown][]) {
        const { account, saved } = await syncedPage();
        mockFetch([pageStats, ["networkSizes", () => [200, { firstDegreeSize: 5100 }]], ["organizationalEntityFollowerStatistics", () => answer]]);
        const r = await syncLinkedInAccount(account, "li-token");
        expect(r.note).toMatch(/earlier ones are kept/);
        expect(await followersByDay(account.id)).toEqual({ ...saved, 1: 5100 });
      }
    });

    it("replaces the history when LinkedIn sends real numbers again", async () => {
      const { account } = await syncedPage();
      mockFetch([pageStats, ["networkSizes", () => [200, { firstDegreeSize: 5100 }]], gains(40)]);
      expect((await syncLinkedInAccount(account, "li-token")).note).not.toMatch(/kept/);
      const now = await followersByDay(account.id);
      expect([now[1], now[2], now[90]]).toEqual([5100, 5060, 5060]);
    });
  });
});

/** What publishToLinkedIn saves, kept the way the post's platformPayload keeps it. */
function memoryState() {
  const box: { current: LiPublishState | null; saves: number } = { current: null, saves: 0 };
  return Object.assign(box, {
    saveState: async (s: LiPublishState | null) => {
      box.current = s ? structuredClone(s) : null;
      box.saves++;
    },
  });
}

const publish = (account: SocialAccount, over: Partial<LinkedInPublishInput> = {}, limits?: LiTimeLimits) =>
  publishToLinkedIn({ account, token: "li-token", contentId: "content-1", text: "x", media: [], state: null, saveState: async () => {}, ...over }, limits);

const postCalls = (calls: { url: string }[]) => calls.filter((c) => c.url.endsWith("/rest/posts"));

describe("LinkedIn publish progress", () => {
  it("reads back only progress saved for the same post, and only well-formed fields", () => {
    const saved = { contentId: "c1", accountId: "a1", fingerprint: "f1", images: ["urn:li:image:1", "not-an-image", null], sentAt: "2026-11-23T08:00:00.000Z", postUrn: "urn:li:share:9" };
    expect(parseLiPublishState(saved, "c1")).toEqual({ contentId: "c1", accountId: "a1", fingerprint: "f1", images: ["urn:li:image:1", null, null], sentAt: saved.sentAt, postUrn: "urn:li:share:9" });
    expect(parseLiPublishState(saved, "another-post")).toBeNull();
    expect(parseLiPublishState({ contentId: "c1", accountId: "a1", fingerprint: "f1", sentAt: "yesterday-ish", postUrn: 5 }, "c1")).toEqual({ contentId: "c1", accountId: "a1", fingerprint: "f1", images: [] });
    expect(parseLiPublishState({ contentId: "c1", fingerprint: "f1" }, "c1")).toBeNull();
    expect(parseLiPublishState({ contentId: "c1" }, "c1")).toBeNull();
    expect(parseLiPublishState("{}", "c1")).toBeNull();
  });

  it("finds the post LinkedIn names when it refuses a duplicate", () => {
    expect(duplicateOf("LinkedIn rejected the request (422): Content is a duplicate of urn:li:share:7123456789")).toBe("urn:li:share:7123456789");
    expect(duplicateOf("Content is a duplicate of urn:li:ugcPost:42.")).toBe("urn:li:ugcPost:42");
    expect(duplicateOf("LinkedIn rejected the request (422): commentary is too long")).toBeNull();
  });
});

describe("LinkedIn publishing", () => {
  it("publishes as the member and returns the platform-confirmed URN", async () => {
    const account = await linkedInAccount({ platformAccountId: "abc123" });
    const calls = mockFetch([["/rest/posts", () => [201, null, { "x-restli-id": "urn:li:share:555" }]]]);
    const r = await publish(account, { text: "Hello (world)" });
    expect(r).toEqual({ kind: "published", urn: "urn:li:share:555", url: "https://www.linkedin.com/feed/update/urn:li:share:555/", recovered: false });
    const body = JSON.parse(String(calls[0]!.init!.body));
    expect(body).toMatchObject({ author: "urn:li:person:abc123", commentary: "Hello \\(world\\)", lifecycleState: "PUBLISHED", visibility: "PUBLIC" });
  });

  it("refuses without the publish permission, and treats unconfirmed posts as non-retryable", async () => {
    const noPublish = await linkedInAccount({ scopes: ["openid", "profile"] });
    await expect(publish(noPublish)).rejects.toMatchObject({ kind: "permission" });

    const account = await linkedInAccount();
    mockFetch([["/rest/posts", () => [201, null]]]);
    await expect(publish(account)).rejects.toMatchObject({ kind: "unconfirmed", retryable: false });

    mockFetch([["/rest/posts", () => [503, { message: "busy" }]]]);
    await expect(publish(account)).rejects.toMatchObject({ retryable: true });

    vi.stubGlobal("fetch", vi.fn(async () => { throw new DOMException("timeout", "TimeoutError"); }));
    await expect(publish(account)).rejects.toMatchObject({ kind: "unconfirmed", retryable: false, message: expect.stringMatching(/before retrying/) });
  });

  it("saves the attempt before the post goes out, and LinkedIn's confirmation as soon as it answers", async () => {
    const account = await linkedInAccount();
    const state = memoryState();
    const seenWhenSent: (string | undefined)[] = [];
    mockFetch([["/rest/posts", () => {
      seenWhenSent.push(state.current?.sentAt);
      return [201, null, { "x-restli-id": "urn:li:share:41" }];
    }]]);
    const r = await publish(account, { contentId: "c-41", saveState: state.saveState });
    expect(r).toMatchObject({ kind: "published", urn: "urn:li:share:41", recovered: false });
    // The attempt was already recorded when LinkedIn received the post.
    expect(seenWhenSent).toEqual([expect.any(String)]);
    expect(state.current).toMatchObject({ contentId: "c-41", images: [], sentAt: expect.any(String), postUrn: "urn:li:share:41" });
  });

  it("records a post LinkedIn already confirmed instead of sending it again, even after an edit", async () => {
    const account = await linkedInAccount();
    const calls = mockFetch([]);
    const state: LiPublishState = { contentId: "c-42", accountId: account.id, fingerprint: "an-older-version", images: [], sentAt: new Date().toISOString(), postUrn: "urn:li:share:42" };
    const r = await publish(account, { contentId: "c-42", text: "edited since", state });
    expect(r).toEqual({ kind: "published", urn: "urn:li:share:42", url: "https://www.linkedin.com/feed/update/urn:li:share:42/", recovered: true });
    expect(calls).toHaveLength(0);
  });

  it("doesn't use a confirmation saved for another account: a post moved to this account is sent here", async () => {
    const account = await linkedInAccount();
    const calls = mockFetch([["/rest/posts", () => [201, null, { "x-restli-id": "urn:li:share:420" }]]]);
    const other: LiPublishState = { contentId: "c-420", accountId: "another-account", fingerprint: "f", images: [], sentAt: new Date().toISOString(), postUrn: "urn:li:share:42" };
    await expect(publish(account, { contentId: "c-420", state: other })).resolves.toMatchObject({ kind: "published", urn: "urn:li:share:420", recovered: false });
    expect(postCalls(calls)).toHaveLength(1);
  });

  it("never sends again a post whose answer was lost (no answer, a dropped connection or a gateway error); an edited version is a new post", async () => {
    const account = await linkedInAccount();
    const lost: [string, () => void][] = [
      ["a 504 from LinkedIn's gateway", () => mockFetch([["/rest/posts", () => [504, { message: "Gateway Timeout" }]]])],
      ["a 502 from LinkedIn's gateway", () => mockFetch([["/rest/posts", () => [502, { message: "Bad Gateway" }]]])],
      ["a dropped connection", () => vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed"); }))],
    ];
    for (const [why, answer] of lost) {
      const state = memoryState();
      answer();
      await expect(publish(account, { contentId: `c-43-${why}`, text: "Lost answer", saveState: state.saveState }), why).rejects.toMatchObject({ kind: "unconfirmed", retryable: false });
      expect(state.current?.sentAt, why).toEqual(expect.any(String));

      // Retries send nothing, whatever LinkedIn would say now.
      const calls = mockFetch([["/rest/posts", () => [201, null, { "x-restli-id": "urn:li:share:43" }]]]);
      await expect(publish(account, { contentId: `c-43-${why}`, text: "Lost answer", state: state.current, saveState: state.saveState }), why).rejects.toMatchObject({ kind: "unconfirmed" });
      await expect(publish(account, { contentId: `c-43-${why}`, text: "Lost answer", state: state.current, saveState: state.saveState, recoverOnly: true }), why).rejects.toMatchObject({ kind: "unconfirmed" });
      expect(postCalls(calls), why).toHaveLength(0);

      // A person changed the post after being told to check: that version is sent.
      await expect(publish(account, { contentId: `c-43-${why}`, text: "Lost answer, edited", state: state.current, saveState: state.saveState }), why).resolves.toMatchObject({ kind: "published", urn: "urn:li:share:43" });
      expect(postCalls(calls), why).toHaveLength(1);
    }
  });

  it("clears the attempt when LinkedIn refuses the post, and names the post a duplicate refusal points to", async () => {
    const account = await linkedInAccount();
    const state = memoryState();
    mockFetch([["/rest/posts", () => [400, { message: "Bad request" }]]]);
    await expect(publish(account, { contentId: "c-44", saveState: state.saveState })).rejects.toMatchObject({ kind: "client", retryable: false });
    expect(state.current).toMatchObject({ contentId: "c-44", images: [] });
    expect(state.current?.sentAt).toBeUndefined();

    mockFetch([["/rest/posts", () => [429, { message: "slow down" }]]]);
    await expect(publish(account, { contentId: "c-44", state: state.current, saveState: state.saveState })).rejects.toMatchObject({ kind: "rate_limit", retryable: true });
    expect(state.current?.sentAt).toBeUndefined();

    mockFetch([["/rest/posts", () => [422, { message: "Content is a duplicate of urn:li:share:7000123", status: 422 }]]]);
    await expect(publish(account, { contentId: "c-44", state: state.current, saveState: state.saveState })).rejects.toMatchObject({
      retryable: false,
      message: expect.stringContaining("https://www.linkedin.com/feed/update/urn:li:share:7000123/"),
    });
    expect(state.current?.sentAt).toBeUndefined();

    // Nothing went live, so the next attempt sends it.
    const calls = mockFetch([["/rest/posts", () => [201, null, { "x-restli-id": "urn:li:share:44" }]]]);
    await expect(publish(account, { contentId: "c-44", state: state.current, saveState: state.saveState })).resolves.toMatchObject({ kind: "published", urn: "urn:li:share:44" });
    expect(postCalls(calls)).toHaveLength(1);
  });

  it("held up for hours: records a confirmed post, and otherwise sends nothing", async () => {
    const account = await linkedInAccount();
    const calls = mockFetch([["/rest/posts", () => [201, null, { "x-restli-id": "urn:li:share:46" }]]]);
    await expect(publish(account, { recoverOnly: true })).resolves.toEqual({ kind: "not_published" });
    const confirmed: LiPublishState = { contentId: "content-1", accountId: account.id, fingerprint: "f", images: [], postUrn: "urn:li:share:45" };
    await expect(publish(account, { recoverOnly: true, state: confirmed })).resolves.toMatchObject({ kind: "published", urn: "urn:li:share:45", recovered: true });
    expect(calls).toHaveLength(0);
  });

  it("doesn't send the post without time left to hear LinkedIn's whole answer", async () => {
    const account = await linkedInAccount();
    const state = memoryState();
    const calls = mockFetch([["/rest/posts", () => [201, null, { "x-restli-id": "urn:li:share:47" }]]]);
    const tight: LiTimeLimits = { publishMs: 1_000, readMs: 1_000, uploadMs: 1_000, postMs: 5_000 };
    const err = await publish(account, { contentId: "c-47", saveState: state.saveState }, tight).catch((e: unknown) => e);
    expect(err).toMatchObject({ kind: "server", retryable: true });
    // The runner adds "Retrying automatically…" when it retries; the message itself never promises a retry.
    expect((err as Error).message).not.toMatch(/try again/i);
    expect(calls).toHaveLength(0);
    expect(state.current).toBeNull();
    await expect(publish(account, { contentId: "c-47", state: state.current, saveState: state.saveState })).resolves.toMatchObject({ kind: "published", urn: "urn:li:share:47" });
  });

  it("retries a post that never left (no connection to LinkedIn), but not one whose connection dropped midway", async () => {
    const account = await linkedInAccount();
    const failWith = (code: string) => vi.stubGlobal("fetch", vi.fn(async () => { throw new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) }); }));
    for (const code of ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "UND_ERR_CONNECT_TIMEOUT"]) {
      const state = memoryState();
      failWith(code);
      await expect(publish(account, { contentId: `c-48-${code}`, saveState: state.saveState }), code).rejects.toMatchObject({ kind: "server", retryable: true, message: expect.stringMatching(/couldn't reach LinkedIn/) });
      expect(state.current?.sentAt, code).toBeUndefined();
    }
    for (const code of ["ECONNRESET", "UND_ERR_SOCKET"]) {
      const state = memoryState();
      failWith(code);
      await expect(publish(account, { contentId: `c-48-${code}`, saveState: state.saveState }), code).rejects.toMatchObject({ kind: "unconfirmed", retryable: false });
      expect(state.current?.sentAt, code).toEqual(expect.any(String));
    }
  });

  it("ends for a person with an accurate reason when the refusal can't be recorded, instead of a false 'may be live' next time", async () => {
    const account = await linkedInAccount();
    mockFetch([["/rest/posts", () => [503, { message: "busy" }]]]);
    let clearing = 0;
    const saveState = async (s: LiPublishState | null) => {
      if (s && !s.sentAt) {
        clearing++;
        throw new Error("database unavailable");
      }
    };
    await expect(publish(account, { contentId: "c-49", saveState })).rejects.toMatchObject({
      kind: "client",
      retryable: false,
      message: expect.stringMatching(/refused this post \(503\), so it wasn't posted[\s\S]*use Retry/),
    });
    expect(clearing).toBe(2);
  });

  it("tries saving LinkedIn's confirmation twice, so a brief database error doesn't lose it", async () => {
    const account = await linkedInAccount();
    mockFetch([["/rest/posts", () => [201, null, { "x-restli-id": "urn:li:share:50" }]]]);
    const state = memoryState();
    let failedOnce = false;
    const saveState = async (s: LiPublishState | null) => {
      if (s?.postUrn && !failedOnce) {
        failedOnce = true;
        throw new Error("database unavailable");
      }
      await state.saveState(s);
    };
    await expect(publish(account, { contentId: "c-50", saveState })).resolves.toMatchObject({ kind: "published", urn: "urn:li:share:50" });
    expect(state.current?.postUrn).toBe("urn:li:share:50");
  });

  it("points Company Page posts to the Page, not a profile", async () => {
    const page = await linkedInAccount({ accountType: "organization", platformAccountId: "5550101", scopes: ["w_organization_social"] });
    mockFetch([["/rest/posts", () => [504, { message: "Gateway Timeout" }]]]);
    await expect(publish(page, { contentId: "c-51" })).rejects.toMatchObject({ kind: "unconfirmed", message: expect.stringMatching(/may already be on the LinkedIn Page[\s\S]*Check the LinkedIn Page/) });
    const member = await linkedInAccount();
    await expect(publish(member, { contentId: "c-52" })).rejects.toMatchObject({ message: expect.stringMatching(/may already be on the LinkedIn profile/) });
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
