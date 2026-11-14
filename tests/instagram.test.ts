import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { cutText } from "@/lib/utils";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { toJson } from "@/lib/json";
import { enqueue } from "@/lib/jobs/queue";
import { runDueJobs } from "@/lib/jobs/runner";
import { buildAuthorizeUrl, exchangeCode, fetchProfile, integrationStatus } from "@/lib/integrations/oauth";
import { ensureAccessToken } from "@/lib/integrations/tokens";
import { fallbackAccountIds, fetchInstagramProfile, syncInstagramAccount } from "@/lib/integrations/instagram";
import {
  classifyGraphError, igFormat, lastPtDays, metricValues, parseAssignedAccounts, parseCodeExchange, parseIgTime, parseProfile, parseTokenInfo, postStats,
  ptMidnight, regainAccessMs, seriesByDay, tooFewFollowersForInsights,
} from "@/lib/integrations/instagram-parse";
import { FakeInstagram, type FakeMedia } from "./helpers/fake-instagram";

const DAY = 86400_000;
const ALL_SCOPES = ["instagram_basic", "instagram_manage_insights", "instagram_content_publish"];

describe("Instagram parsing", () => {
  it("reads the code exchange's token, which by default never expires", () => {
    expect(parseCodeExchange({ access_token: "a", token_type: "bearer" })).toEqual({ accessToken: "a", expiresAt: undefined });
    expect(parseCodeExchange({ access_token: "b", expires_in: 5183944 }, 0).expiresAt!.getTime()).toBe(5183944_000);
    expect(() => parseCodeExchange({ error: "nope" })).toThrow(/access token/);
  });

  it("reads the granted permissions and expiry from debug_token", () => {
    expect(parseTokenInfo({ data: { scopes: ["instagram_basic", 3, "instagram_content_publish"], expires_at: 0 } })).toEqual({ scopes: ["instagram_basic", "instagram_content_publish"], expiresAt: undefined, instagramIds: [] });
    expect(parseTokenInfo({ data: { expires_at: 1800000000 } }).expiresAt!.getTime()).toBe(1800000000_000);
    expect(parseTokenInfo(null)).toEqual({ scopes: [], expiresAt: undefined, instagramIds: [] });
  });

  it("reads the Instagram accounts each Instagram permission was granted for", () => {
    const info = parseTokenInfo({
      data: {
        granular_scopes: [
          { scope: "instagram_basic", target_ids: ["1784", 1785] },
          { scope: "instagram_content_publish", target_ids: ["1784"] },
          { scope: "business_management", target_ids: ["999"] },
          { scope: "instagram_manage_insights" },
          "junk",
        ],
      },
    });
    expect(info.instagramIds).toEqual(["1784", "1785"]);
  });

  it("lists the Instagram accounts shared at sign-in", () => {
    expect(parseAssignedAccounts({ data: [{ id: "1784", username: "shop" }, { id: 99 }, { username: "no-id" }] })).toEqual([{ id: "1784", username: "shop" }, { id: "99", username: null }]);
    expect(parseAssignedAccounts({})).toEqual([]);
  });

  it("reads the professional account's profile", () => {
    const p = parseProfile({ id: "17841", username: "shop", name: " Shop ", followers_count: 120 });
    expect(p).toMatchObject({ userId: "17841", username: "shop", name: "Shop", accountType: "business", followers: 120 });
    expect(parseProfile({ data: [{ id: "9", username: "x" }] })).toMatchObject({ userId: "9", name: null, followers: null });
    expect(() => parseProfile({ id: "17841" })).toThrow();
  });

  it("maps media to formats and stats", () => {
    expect(igFormat({ media_type: "IMAGE", media_product_type: "FEED" })).toBe("post");
    expect(igFormat({ media_type: "CAROUSEL_ALBUM", media_product_type: "FEED" })).toBe("carousel");
    expect(igFormat({ media_type: "VIDEO", media_product_type: "REELS" })).toBe("reel");
    expect(igFormat({ media_type: "VIDEO", media_product_type: "FEED" })).toBe("reel");
    expect(igFormat({ media_type: "IMAGE", media_product_type: "STORY" })).toBe("story");
    const reel = { id: "1", media_type: "VIDEO", media_product_type: "REELS" };
    expect(postStats(reel, { reach: 5, views: 9, likes: 2, comments: 1, saved: 3, shares: 4 })).toEqual({ reach: 5, impressions: 9, videoViews: 9, likes: 2, comments: 1, shares: 4, saves: 3 });
    // Without insights, the media's own like and comment counts are used.
    expect(postStats({ id: "2", like_count: 7, comments_count: 2 }, null)).toMatchObject({ reach: null, impressions: null, likes: 7, comments: 2, saves: null });
  });

  it("reads insights values in either shape and Instagram's timestamps", () => {
    expect(metricValues([{ name: "reach", values: [{ value: 12 }] }, { name: "views", total_value: { value: 40 } }, { name: "x", values: [{ value: "n/a" }] }])).toEqual({ reach: 12, views: 40 });
    expect(parseIgTime("2026-11-04T12:30:00+0000")!.toISOString()).toBe("2026-11-04T12:30:00.000Z");
    expect(parseIgTime("nope")).toBeNull();
  });

  it("works in Pacific-time days, across daylight saving changes", () => {
    expect(ptMidnight("2026-01-15").toISOString()).toBe("2026-01-15T08:00:00.000Z");
    expect(ptMidnight("2026-07-15").toISOString()).toBe("2026-07-15T07:00:00.000Z");
    expect(ptMidnight("2026-03-08").toISOString()).toBe("2026-03-08T08:00:00.000Z"); // clocks go forward later that night
    expect(ptMidnight("2026-11-01").toISOString()).toBe("2026-11-01T07:00:00.000Z"); // clocks go back later that night
    // A daily value ends at the next midnight, so it belongs to the day before its end_time.
    expect(seriesByDay([{ name: "reach", values: [{ value: 3, end_time: "2026-11-05T08:00:00+0000" }] }], "reach")).toEqual({ "2026-11-04": 3 });
    // 05:00 UTC on 6 November is still the evening of the 5th in California.
    expect(lastPtDays(3, new Date("2026-11-06T05:00:00Z"))).toEqual(["2026-11-02", "2026-11-03", "2026-11-04"]);
  });

  it("classifies Graph API errors and reads how long to wait", () => {
    expect(classifyGraphError(400, 190)).toBe("auth");
    expect(classifyGraphError(400, 4)).toBe("rate_limit");
    expect(classifyGraphError(403, 10)).toBe("permission");
    expect(classifyGraphError(400, 100)).toBe("client");
    expect(classifyGraphError(503, null)).toBe("server");
    expect(regainAccessMs(new Headers({ "x-app-usage": '{"call_count":100,"estimated_time_to_regain_access":7}' }))).toBe(7 * 60_000);
    expect(regainAccessMs(new Headers())).toBeNull();
  });

  it("tells Instagram's refusal of daily insights for small accounts from other refusals", () => {
    const denied = "Instagram denied access (a permission is missing): (#10) Application does not have permission for this action";
    expect(tooFewFollowersForInsights(42, denied)).toBe(true);
    expect(tooFewFollowersForInsights(100, denied)).toBe(false);
    expect(tooFewFollowersForInsights(5000, denied)).toBe(false);
    expect(tooFewFollowersForInsights(null, denied)).toBe(false);
    // Meta saying so counts, whatever the follower count.
    expect(tooFewFollowersForInsights(5000, "Instagram denied access (a permission is missing): (#10) Not enough viewers for the media to show insights")).toBe(true);
    expect(tooFewFollowersForInsights(null, "Instagram rejected the request (400): (#100) Insights need at least 100 followers")).toBe(true);
    expect(tooFewFollowersForInsights(5000, "Instagram rejected the request (400): (#100) metric[0] must be one of the following values: reach, follower_count")).toBe(false);
  });
});

let fake: FakeInstagram;
beforeEach(() => {
  fake = new FakeInstagram().install();
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Connecting Instagram with Unified login", () => {
  it("is configured from the Meta app ID, secret and the Instagram configuration", () => {
    expect(integrationStatus("instagram").oauthConfigured).toBe(true);
  });

  it("sends people to Facebook Login for Business with the Instagram configuration, not a scope list", () => {
    const url = new URL(buildAuthorizeUrl("instagram", "state-1"));
    expect(url.origin + url.pathname).toBe("https://www.facebook.com/v27.0/dialog/oauth");
    expect(url.searchParams.get("client_id")).toBe("meta-test-app");
    expect(url.searchParams.get("config_id")).toBe("987654321");
    expect(url.searchParams.get("override_default_response_type")).toBe("true");
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("state")).toBe("state-1");
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:3000/api/oauth/instagram/callback");
    expect(url.searchParams.has("scope")).toBe(false);
  });

  it("exchanges the code for a token that doesn't expire, with the permissions actually granted", async () => {
    fake.grantedScopes = ["instagram_basic", "instagram_content_publish"];
    const t = await exchangeCode("instagram", "the-code");
    expect(t).toEqual({ accessToken: "system-user-token", expiresAt: undefined, scopes: ["instagram_basic", "instagram_content_publish"] });
    const [code, swap, debug] = fake.calls;
    expect(code!.url.pathname).toBe("/v27.0/oauth/access_token");
    // A system-user token can't be swapped for a long-lived one; the refusal is ignored.
    expect(swap!.url.searchParams.get("grant_type")).toBe("fb_exchange_token");
    expect(Object.fromEntries(code!.url.searchParams)).toEqual({
      client_id: "meta-test-app",
      client_secret: "meta-test-secret",
      code: "the-code",
      redirect_uri: "http://localhost:3000/api/oauth/instagram/callback",
    });
    expect(debug!.url.pathname).toBe("/v27.0/debug_token");
    expect(debug!.url.searchParams.get("input_token")).toBe("system-user-token");
    expect(debug!.url.searchParams.get("access_token")).toBe("meta-test-app|meta-test-secret");
  });

  it("swaps a short-lived user token for a long-lived one (configurations that issue user tokens)", async () => {
    fake.userTokens = true;
    const t = await exchangeCode("instagram", "the-code");
    expect(t.accessToken).toBe("long-user-token");
    expect(t.expiresAt!.getTime()).toBeGreaterThan(Date.now() + 50 * 86400_000);
    const swap = fake.calls.find((c) => c.url.searchParams.get("grant_type") === "fb_exchange_token")!;
    expect(swap.url.searchParams.get("fb_exchange_token")).toBe("short-user-token");
    expect(fake.calls.find((c) => c.url.pathname.endsWith("/debug_token"))!.url.searchParams.get("input_token")).toBe("long-user-token");
  });

  it("assumes the configuration's permissions when debug_token is unavailable, and fails on a bad code", async () => {
    fake.failNext("debug", { status: 500, body: { error: { message: "Temporary", code: 2 } } });
    expect((await exchangeCode("instagram", "the-code")).scopes).toEqual(ALL_SCOPES);
    fake.failNext("code", { status: 400, body: { error: { message: "This authorization code has expired.", type: "OAuthException", code: 100 } } });
    await expect(exchangeCode("instagram", "bad")).rejects.toThrow(/Instagram rejected the request/);
  });

  it("adds every Instagram account shared at sign-in, with its profile", async () => {
    const [p] = await fetchProfile("instagram", "system-user-token");
    expect(p).toEqual({
      platformAccountId: "17841400000000001",
      username: "crumbandco",
      displayName: "Crumb & Co.",
      accountType: "business",
      imageUrl: "https://scontent.cdninstagram.com/v/p.jpg",
    });
    // The token check lists the account, so the other places aren't asked.
    expect(fake.calls.map((c) => c.url.pathname)).toEqual(["/v27.0/debug_token", "/v27.0/17841400000000001"]);
    expect(fake.calls[0]!.url.searchParams.get("input_token")).toBe("system-user-token");

    // The token check unavailable: assigned_instagram_accounts is enough.
    fake.failNext("debug", { status: 500, body: { error: { message: "Temporary", code: 2 } } });
    expect(await fetchProfile("instagram", "system-user-token")).toHaveLength(1);

    // Nowhere lists an account: logged with each place's outcome.
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const noTargets = { status: 200, body: { data: { type: "SYSTEM_USER", scopes: ["instagram_basic"], granular_scopes: [{ scope: "instagram_basic" }] } } };
    fake.failNext("debug", noTargets);
    fake.failNext("accounts", { status: 200, body: { data: [] } });
    expect(await fetchProfile("instagram", "system-user-token")).toEqual([]);
    expect(String(warn.mock.calls.at(-1)?.[0])).toMatch(/no shared accounts found: .*type=SYSTEM_USER granular=instagram_basic:all .*assigned=0 me_instagram=error.*business=0 my_businesses=0 pages=0/);

    // The business that granted access lists it.
    fake.clientBusinessId = "842728215552013";
    fake.businessInstagramIds = [fake.profile.id as string];
    fake.failNext("debug", noTargets);
    fake.failNext("accounts", { status: 200, body: { data: [] } });
    expect((await fetchProfile("instagram", "system-user-token")).map((a) => a.platformAccountId)).toEqual(["17841400000000001"]);

    // A person's token (user tokens with business_management): the businesses they manage list it.
    fake.clientBusinessId = null;
    fake.businessInstagramIds = [];
    fake.managedBusinesses = [{ id: "842728215552013", instagramIds: [fake.profile.id as string] }];
    fake.failNext("debug", { status: 200, body: { data: { type: "USER", scopes: ["business_management", "instagram_basic"], granular_scopes: [{ scope: "business_management" }, { scope: "instagram_basic" }] } } });
    fake.failNext("accounts", { status: 200, body: { data: [] } });
    expect((await fetchProfile("instagram", "long-user-token")).map((a) => a.platformAccountId)).toEqual(["17841400000000001"]);

    // The Meta app and the Instagram account share a business portfolio: Meta lists nothing, but the
    // configured fallback IDs are tried, and only the ones this token can read are added.
    fake.clientBusinessId = null;
    fake.managedBusinesses = [];
    fake.unreadableIds = new Set(["17841499999999999"]);
    fake.failNext("debug", noTargets);
    fake.failNext("accounts", { status: 200, body: { data: [] } });
    const viaFallback = await fetchInstagramProfile("system-user-token", ["17841499999999999", "17841400000000001"]);
    expect(viaFallback.map((a) => a.platformAccountId)).toEqual(["17841400000000001"]);
    expect(String(warn.mock.calls.at(-1)?.[0])).not.toMatch(/fallback/);
    // No fallback configured: the lookup isn't made, and nothing is found.
    fake.failNext("debug", noTargets);
    fake.failNext("accounts", { status: 200, body: { data: [] } });
    expect(await fetchInstagramProfile("system-user-token", [])).toEqual([]);
    expect(fallbackAccountIds(" 17841472205701078, abc,17841472205701078 ,, 42")).toEqual(["17841472205701078", "42"]);
    fake.unreadableIds = new Set();

    // A Page with the Instagram account linked lists it.
    fake.managedBusinesses = [];
    fake.businessInstagramIds = [];
    fake.pageInstagramIds = [fake.profile.id as string];
    fake.failNext("debug", noTargets);
    fake.failNext("accounts", { status: 200, body: { data: [] } });
    expect(await fetchProfile("instagram", "system-user-token")).toHaveLength(1);
    warn.mockRestore();
  });
});

// ------------------------------------------------------------------ database-backed

let workspaceId: string;
beforeAll(async () => {
  const u = await db.user.create({ data: { email: `ig${Date.now()}@example.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
  const ws = await db.workspace.create({ data: { name: "IG Bakery", ownerUserId: u.id } });
  workspaceId = ws.id;
  await db.workspaceMember.create({ data: { workspaceId, userId: u.id, role: "owner" } });
});

let n = 0;
async function igAccount(opts: { scopes?: string[]; expiresInDays?: number } = {}) {
  n++;
  return db.socialAccount.create({
    data: {
      workspaceId,
      platform: "instagram",
      platformAccountId: `1784${Date.now()}${n}`,
      username: "old-name",
      displayName: "Old name",
      accountType: "business",
      isDemo: false,
      connectionStatus: "connected",
      grantedScopes: toJson(opts.scopes ?? ALL_SCOPES),
      encryptedAccessToken: encryptSecret("long-token"),
      tokenExpiresAt: new Date(Date.now() + (opts.expiresInDays ?? 55) * DAY),
    },
  });
}

const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "+0000");

describe("Instagram import", () => {
  const now = new Date("2026-11-06T12:00:00Z");
  const ago = (days: number) => iso(new Date(now.getTime() - days * DAY));
  const media: FakeMedia[] = [
    { id: "17900000000000101", caption: "Fresh sourdough", media_type: "IMAGE", media_product_type: "FEED", timestamp: ago(2), permalink: "https://www.instagram.com/p/a/" },
    { id: "17900000000000102", caption: "Behind the scenes", media_type: "VIDEO", media_product_type: "REELS", timestamp: ago(10) },
    { id: "17900000000000103", caption: "Menu", media_type: "CAROUSEL_ALBUM", media_product_type: "FEED", timestamp: ago(20) },
    { id: "17900000000000104", media_type: "IMAGE", media_product_type: "STORY", timestamp: ago(1) },
    { id: "17900000000000105", caption: "Summer special", media_type: "IMAGE", media_product_type: "FEED", timestamp: ago(60) },
    { id: "17900000000000106", caption: "Opening day", media_type: "IMAGE", media_product_type: "FEED", timestamp: ago(200) },
  ];

  it("imports the profile, posts and reels with their results, and daily reach, views and followers", async () => {
    fake.media = media;
    fake.noViews.add("17900000000000103");
    const account = await igAccount();
    const r = await syncInstagramAccount(account, "long-token", now);
    expect(r).toEqual({ posts: 4, days: 91, note: null });

    const updated = await db.socialAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(updated).toMatchObject({ username: "crumbandco", displayName: "Crumb & Co.", profileImageUrl: "https://scontent.cdninstagram.com/v/p.jpg" });

    const posts = await db.platformPost.findMany({ where: { socialAccountId: account.id }, orderBy: { platformPostId: "asc" } });
    // The story and the 200-day-old post are left out.
    expect(posts.map((p) => [p.platformPostId.slice(-3), p.format])).toEqual([["101", "post"], ["102", "reel"], ["103", "carousel"], ["105", "post"]]);
    expect(posts[0]).toMatchObject({ caption: "Fresh sourdough", url: "https://www.instagram.com/p/a/", reach: 1010, impressions: 2020, videoViews: null, likes: 202, comments: 101, saves: 303, shares: 404 });
    expect(posts[1]).toMatchObject({ impressions: 2040, videoViews: 2040 });
    // Instagram refused views for this one, so the smaller metric set was used.
    expect(posts[2]).toMatchObject({ reach: 1030, impressions: null, saves: 309 });

    const days = await db.accountMetricDaily.findMany({ where: { socialAccountId: account.id }, orderBy: { date: "asc" } });
    expect(days).toHaveLength(91);
    const day = (k: string) => days.find((d) => d.date.toISOString().startsWith(k))!;
    expect(day("2026-08-08")).toMatchObject({ reach: FakeInstagram.reachFor("2026-08-08"), impressions: FakeInstagram.viewsFor("2026-08-08"), followers: null });
    expect(day("2026-11-05")).toMatchObject({ reach: FakeInstagram.reachFor("2026-11-05"), impressions: FakeInstagram.viewsFor("2026-11-05") });
    expect(day("2026-11-06")).toMatchObject({ followers: 1520, reach: null, impressions: null });
    expect(fake.callsTo("/insights", ["metric", "reach"])).toHaveLength(4);
    expect(fake.callsTo("/insights", ["metric", "views"])).toHaveLength(90);

    // The next day's sync only refreshes recent posts and the days Instagram may still revise.
    fake.calls = [];
    const again = await syncInstagramAccount(account, "long-token", now);
    expect(again.posts).toBe(3);
    expect(fake.callsTo("/insights", ["metric", "views"])).toHaveLength(3);
    expect(fake.calls.some((c) => c.url.pathname.includes("17900000000000105"))).toBe(false);
    // Stored days keep their views when only reach was refetched.
    expect((await db.accountMetricDaily.findFirstOrThrow({ where: { socialAccountId: account.id, date: new Date("2026-08-08T00:00:00Z") } })).impressions).toBe(FakeInstagram.viewsFor("2026-08-08"));
  });

  it("shortens a long caption without cutting an emoji in half, which the database can't store", async () => {
    // The 280th unit is the first half of the emoji: a plain cut would leave half of it.
    const long = `${"x".repeat(279)}🍞 fresh bread every morning`;
    fake.media = [{ ...media[0]!, caption: long }];
    const account = await igAccount();
    await syncInstagramAccount(account, "long-token", now);
    const [post] = await db.platformPost.findMany({ where: { socialAccountId: account.id } });
    expect(post!.caption).toBe("x".repeat(279));

    expect(cutText("ab🍞", 3)).toBe("ab");
    expect(cutText("ab🍞", 4)).toBe("ab🍞");
    expect(cutText("abc", 10)).toBe("abc");
  });

  it("still completes when Instagram withholds daily account insights (accounts under 100 followers)", async () => {
    fake.media = media;
    fake.profile.followers_count = 42;
    // Meta's refusal doesn't say why: the follower count does.
    fake.failNext("user_insights", { status: 400, body: { error: { message: "(#10) Application does not have permission for this action", type: "OAuthException", code: 10 } } });
    const account = await igAccount();
    const r = await syncInstagramAccount(account, "long-token", now);
    expect(r.posts).toBe(4);
    expect(r.note).toMatch(/100 or more followers/);
    // Posts keep their own results, and today's follower count is still stored.
    expect(await db.platformPost.count({ where: { socialAccountId: account.id } })).toBe(4);
    const days = await db.accountMetricDaily.findMany({ where: { socialAccountId: account.id } });
    expect(days.find((d) => d.followers !== null)?.followers).toBe(42);
    // Outages still fail the sync, so it's retried.
    fake.failNext("user_insights", { status: 500, body: { error: { message: "Temporary", code: 2 } } });
    await expect(syncInstagramAccount(account, "long-token", now)).rejects.toThrow(/temporarily unavailable/);
  });

  it("fails with Instagram's own reason when it refuses daily insights for an account with enough followers", async () => {
    await db.job.deleteMany({ where: { type: "sync_account", status: { in: ["queued", "running"] } } });
    fake.profile.followers_count = 5000;
    fake.failNext("user_insights", { status: 403, body: { error: { message: "(#10) Application does not have permission for this action", type: "OAuthException", code: 10 } } });
    const account = await igAccount();
    await enqueue("sync_account", `sync:${account.id}:insights`, { socialAccountId: account.id }, { workspaceId });
    await runDueJobs(5, { types: ["sync_account"] });
    // The account shows the real problem, not the note for small accounts, and the sync isn't counted as done.
    const after = await db.socialAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(after.lastError).toBe("Instagram denied access (a permission is missing): (#10) Application does not have permission for this action");
    expect(after.lastSyncAt).toBeNull();
    expect((await db.job.findUniqueOrThrow({ where: { idempotencyKey: `sync:${account.id}:insights` } })).status).toBe("dead");
  });

  it("pages through posts, and imports like and comment counts without the insights permission", async () => {
    fake.media = Array.from({ length: 55 }, (_, i) => ({
      id: `179100000000${String(i).padStart(5, "0")}`,
      media_type: "IMAGE" as const,
      media_product_type: "FEED" as const,
      timestamp: ago(i + 1),
      like_count: 7,
      comments_count: 2,
    }));
    const account = await igAccount({ scopes: ["instagram_basic"] });
    const r = await syncInstagramAccount(account, "long-token", now);
    expect(r.posts).toBe(55);
    expect(r.note).toMatch(/Reconnect and allow insights/);
    expect(fake.callsTo("/media")).toHaveLength(2);
    expect(fake.calls.some((c) => c.url.pathname.endsWith("/insights"))).toBe(false);
    const post = await db.platformPost.findFirstOrThrow({ where: { socialAccountId: account.id } });
    expect(post).toMatchObject({ likes: 7, comments: 2, reach: null, impressions: null });
    // Only today's follower count is stored.
    expect(await db.accountMetricDaily.count({ where: { socialAccountId: account.id } })).toBe(1);
  });
});

describe("Instagram access", () => {
  it("uses the stored token as it is: Unified login tokens don't need renewing", async () => {
    const account = await igAccount({ expiresInDays: 40 });
    expect(await ensureAccessToken(account)).toBe("long-token");
    expect(fake.calls).toHaveLength(0);
    expect(decryptSecret((await db.socialAccount.findUniqueOrThrow({ where: { id: account.id } })).encryptedAccessToken!)).toBe("long-token");
  });

  it("marks the account for reconnecting when Instagram rejects the token", async () => {
    await db.job.deleteMany({ where: { type: "sync_account", status: { in: ["queued", "running"] } } });
    const account = await igAccount();
    fake.failNext("me", { status: 400, body: { error: { message: "Error validating access token", type: "OAuthException", code: 190 } } });
    await enqueue("sync_account", `sync:${account.id}:test`, { socialAccountId: account.id }, { workspaceId });
    await runDueJobs(5, { types: ["sync_account"] });
    const after = await db.socialAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(after.connectionStatus).toBe("expired");
    expect(after.lastError).toMatch(/Reconnect/);
  });

  it("waits as long as Meta asks after a rate limit", async () => {
    await db.job.deleteMany({ where: { type: "sync_account", status: { in: ["queued", "running"] } } });
    const account = await igAccount();
    fake.failNext("me", {
      status: 400,
      body: { error: { message: "Application request limit reached", code: 4 } },
      headers: { "x-app-usage": '{"call_count":100,"estimated_time_to_regain_access":30}' },
    });
    await enqueue("sync_account", `sync:${account.id}:rate`, { socialAccountId: account.id }, { workspaceId });
    const before = Date.now();
    await runDueJobs(5, { types: ["sync_account"] });
    const job = await db.job.findUniqueOrThrow({ where: { idempotencyKey: `sync:${account.id}:rate` } });
    expect(job.status).toBe("queued");
    expect(job.lastError).toMatch(/rate limit/);
    expect(job.runAt.getTime()).toBeGreaterThanOrEqual(before + 30 * 60_000);
    expect((await db.socialAccount.findUniqueOrThrow({ where: { id: account.id } })).connectionStatus).toBe("connected");
  });
});
