import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { createHash } from "node:crypto";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { decryptSecret, encryptSecret } from "@/lib/crypto";
import { putObject } from "@/lib/media";
import { buildAuthorizeUrl, exchangeCode, fetchProfile, integrationStatus, requestedScopes } from "@/lib/integrations/oauth";
import { ensureAccessToken } from "@/lib/integrations/tokens";
import { publishToX, XError } from "@/lib/integrations/x";
import { xRetryAfterMs, xTextLength } from "@/lib/integrations/x-parse";
import { PublishError, publishContent, publishRouteFor } from "@/lib/integrations/adapters";
import { revokeAccountAccess, revokeRequest } from "@/lib/integrations/revoke";
import { validateForPlatform } from "@/lib/ai/review";
import { accountCapabilities } from "@/lib/account-capabilities";
import { enqueue } from "@/lib/jobs/queue";
import { runDueJobs } from "@/lib/jobs/runner";
import { FakeX, FAKE_X_CLIENT } from "./helpers/fake-x";

/**
 * X: sign-in with OAuth 2.0 + PKCE through the real start and callback routes, token refresh with
 * rotating refresh tokens, profile lookup, publishing text and photos (with X's error semantics),
 * and revoking access on disconnect. X itself is a stand-in (tests/helpers/fake-x).
 */

// The OAuth routes read cookies and the signed-in workspace from the request; here they're in memory.
const jar = vi.hoisted(() => new Map<string, string>());
const session = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (opts: string | { name: string }) => void jar.delete(typeof opts === "string" ? opts : opts.name),
  }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspace")>()),
  getWorkspaceContext: async () => session.ctx,
}));

const { GET: startRoute } = await import("@/app/api/oauth/[platform]/start/route");
const { GET: callbackRoute } = await import("@/app/api/oauth/[platform]/callback/route");

const S256 = (v: string) => createHash("sha256").update(v).digest("base64url");
const ALL_SCOPES = ["tweet.read", "users.read", "tweet.write", "media.write", "offline.access"];

let workspaceId: string;
let userId: string;
let fake: FakeX;
const publishingBefore = env.FEATURE_PUBLISHING_PLATFORMS;

beforeAll(async () => {
  const u = await db.user.create({ data: { email: `x${Date.now()}@example.test`, name: "X Tester", passwordHash: "x", emailVerifiedAt: new Date() } });
  userId = u.id;
  const ws = await db.workspace.create({ data: { name: "X Bakery", ownerUserId: u.id } });
  workspaceId = ws.id;
  await db.workspaceMember.create({ data: { workspaceId, userId, role: "owner" } });
  session.ctx = { user: { id: userId }, workspace: { id: workspaceId, timezone: "Asia/Kolkata" }, role: "owner", memberships: [], can: () => true };
  // Publishing to X is switched on for this file only (as after the live check in docs/x-setup.md).
  env.FEATURE_PUBLISHING_PLATFORMS = `${publishingBefore},x`;
});
afterAll(() => {
  env.FEATURE_PUBLISHING_PLATFORMS = publishingBefore;
});
beforeEach(() => {
  fake = new FakeX().install();
  jar.clear();
});
afterEach(() => vi.unstubAllGlobals());

let n = 0;
async function xAccount(over: Partial<{ scopes: string[]; tokenExpiresAt: Date | null; refresh: string | null; username: string; token: string }> = {}) {
  n++;
  return db.socialAccount.create({
    data: {
      workspaceId,
      platform: "x",
      platformAccountId: `16000${Date.now()}${n}`,
      username: over.username ?? "acmebakery",
      displayName: "Acme Bakery",
      accountType: "user",
      grantedScopes: JSON.stringify(over.scopes ?? ALL_SCOPES),
      encryptedAccessToken: encryptSecret(over.token ?? "x-access-0"),
      encryptedRefreshToken: over.refresh === null ? null : encryptSecret(over.refresh ?? "x-refresh-0"),
      tokenExpiresAt: over.tokenExpiresAt === undefined ? new Date(Date.now() + 2 * 3600_000) : over.tokenExpiresAt,
    },
  });
}

async function photo(kind: "png" | "webp" | "tiff" | "jpeg", name = `photo.${kind}`) {
  const img = sharp({ create: { width: 800, height: 600, channels: 3, background: "#c85028" } });
  const data = kind === "png" ? await img.png().toBuffer() : kind === "webp" ? await img.webp().toBuffer() : kind === "tiff" ? await img.tiff().toBuffer() : await img.jpeg().toBuffer();
  const id = crypto.randomUUID();
  const mimeType = `image/${kind}`;
  const storagePath = await putObject(workspaceId, id, kind, data, mimeType);
  return db.mediaAsset.create({ data: { id, workspaceId, storagePath, fileName: name, mimeType, sizeBytes: data.length, createdById: userId } });
}

const asMedia = (a: Awaited<ReturnType<typeof photo>>, altText?: string) => ({ storagePath: a.storagePath, mimeType: a.mimeType, sizeBytes: a.sizeBytes, fileName: a.fileName, altText });

describe("X sign-in (OAuth 2.0 with PKCE)", () => {
  it("is connectable once X_CLIENT_ID and X_CLIENT_SECRET are set, and explains each scope", async () => {
    expect(integrationStatus("x")).toMatchObject({ oauthConfigured: true, publishingVerified: true, reason: null });
    expect(requestedScopes("x").map((s) => s.scope)).toEqual(ALL_SCOPES);
    expect(requestedScopes("x").every((s) => s.reason.length > 10)).toBe(true);
    const { X_CLIENT_SECRET: secret } = env;
    env.X_CLIENT_SECRET = undefined;
    try {
      expect(integrationStatus("x")).toMatchObject({ oauthConfigured: false, reason: expect.stringMatching(/not configured/) });
    } finally {
      env.X_CLIENT_SECRET = secret;
    }
  });

  it("sends an S256 code challenge for X, and nothing PKCE for other providers", () => {
    const verifier = "v".repeat(64);
    const url = new URL(buildAuthorizeUrl("x", "state123", verifier));
    expect(url.origin + url.pathname).toBe("https://x.com/i/oauth2/authorize");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: FAKE_X_CLIENT.id,
      redirect_uri: "http://localhost:3000/api/oauth/x/callback",
      response_type: "code",
      state: "state123",
      scope: ALL_SCOPES.join(" "),
      code_challenge: S256(verifier),
      code_challenge_method: "S256",
    });
    expect(() => buildAuthorizeUrl("x", "state123")).toThrow(/verifier/);
    const li = new URL(buildAuthorizeUrl("linkedin", "s", verifier));
    expect(li.searchParams.has("code_challenge")).toBe(false);
  });

  it("keeps the verifier in the httpOnly cookie through the start and callback routes, and saves the account", async () => {
    const params = { params: Promise.resolve({ platform: "x" }) };
    const start = await startRoute(new Request("http://localhost:3000/api/oauth/x/start"), params);
    const authorize = new URL(start.headers.get("location")!);
    expect(authorize.origin).toBe("https://x.com");
    const saved = JSON.parse(jar.get("rf_oauth")!) as { state: string; platform: string; workspaceId: string; codeVerifier: string };
    expect(saved).toMatchObject({ platform: "x", workspaceId });
    expect(saved.codeVerifier).toMatch(/^[A-Za-z0-9_-]{43,128}$/);
    // Only the challenge leaves the browser; the verifier never appears in the authorize URL.
    expect(authorize.searchParams.get("code_challenge")).toBe(S256(saved.codeVerifier));
    expect(authorize.toString()).not.toContain(saved.codeVerifier);
    expect(authorize.searchParams.get("state")).toBe(saved.state);

    // X sends the person back with a code that only exchanges with the matching verifier.
    fake.codes.set("auth-code-1", authorize.searchParams.get("code_challenge")!);
    const back = await callbackRoute(new Request(`http://localhost:3000/api/oauth/x/callback?state=${saved.state}&code=auth-code-1`), params);
    expect(back.headers.get("location")).toBe("http://localhost:3000/app/accounts?connected=1");
    expect(jar.has("rf_oauth")).toBe(false);

    const exchange = fake.calls.find((c) => c.url.endsWith("/2/oauth2/token"))!;
    expect(new URLSearchParams(String(exchange.body)).get("code_verifier")).toBe(saved.codeVerifier);
    const account = await db.socialAccount.findFirstOrThrow({ where: { workspaceId, platform: "x", platformAccountId: fake.user.id } });
    expect(account).toMatchObject({ username: "acmebakery", displayName: "Acme Bakery", accountType: "user", connectionStatus: "connected", profileImageUrl: "https://pbs.twimg.com/profile_images/1/avatar_200x200.jpg" });
    expect(decryptSecret(account.encryptedAccessToken!)).toBe("x-access-1");
    expect(decryptSecret(account.encryptedRefreshToken!)).toBe("x-refresh-1");
    expect(account.tokenExpiresAt!.getTime() - Date.now()).toBeGreaterThan(7000_000);
    expect(account.tokenExpiresAt!.getTime() - Date.now()).toBeLessThanOrEqual(7200_000);
    expect(JSON.parse(account.grantedScopes)).toEqual(["tweet.read", "tweet.write", "users.read", "media.write", "offline.access"]);
  });

  it("refuses the callback when the cookie has no verifier, without calling X", async () => {
    jar.set("rf_oauth", JSON.stringify({ state: "s1", platform: "x", workspaceId }));
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const back = await callbackRoute(new Request("http://localhost:3000/api/oauth/x/callback?state=s1&code=c"), { params: Promise.resolve({ platform: "x" }) });
    error.mockRestore();
    expect(back.headers.get("location")).toBe("http://localhost:3000/app/accounts?error=exchange");
    expect(fake.calls).toHaveLength(0);
  });

  it("exchanges the code as a confidential client: HTTP Basic, verifier in the body, no secret in the body", async () => {
    fake.codes.set("code-2", S256("my-verifier-".repeat(5)));
    const t = await exchangeCode("x", "code-2", "my-verifier-".repeat(5));
    expect(t).toMatchObject({ accessToken: "x-access-1", refreshToken: "x-refresh-1", scopes: expect.arrayContaining(["tweet.write", "offline.access"]) });
    const call = fake.calls[0]!;
    expect(call.auth).toBe(`Basic ${Buffer.from("x-test-client:x-test-secret").toString("base64")}`);
    const form = new URLSearchParams(String(call.body));
    expect(Object.fromEntries(form)).toEqual({ grant_type: "authorization_code", code: "code-2", redirect_uri: "http://localhost:3000/api/oauth/x/callback", code_verifier: "my-verifier-".repeat(5) });
    // A wrong verifier is refused by X.
    fake.codes.set("code-3", S256("right"));
    await expect(exchangeCode("x", "code-3", "wrong")).rejects.toThrow(/Token exchange failed \(400\)/);
    await expect(exchangeCode("x", "code-3")).rejects.toThrow(/verifier/);
  });
});

describe("X tokens", () => {
  it("refreshes a 2-hour token and stores the rotated refresh token each time", async () => {
    const account = await xAccount({ tokenExpiresAt: new Date(Date.now() + 60_000), refresh: "x-refresh-0" });
    expect(await ensureAccessToken(account)).toBe("x-access-1");
    let after = await db.socialAccount.findUniqueOrThrow({ where: { id: account.id } });
    expect(decryptSecret(after.encryptedRefreshToken!)).toBe("x-refresh-1");
    expect(after.tokenExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 7000_000);
    const refresh = fake.calls.find((c) => c.url.endsWith("/2/oauth2/token"))!;
    expect(Object.fromEntries(new URLSearchParams(String(refresh.body)))).toEqual({ grant_type: "refresh_token", refresh_token: "x-refresh-0" });
    expect(refresh.auth).toMatch(/^Basic /);
    // The old refresh token is spent; the next refresh uses the new one.
    expect(fake.refreshTokens.has("x-refresh-0")).toBe(false);
    after = await db.socialAccount.update({ where: { id: account.id }, data: { tokenExpiresAt: new Date(Date.now() + 60_000) } });
    expect(await ensureAccessToken(after)).toBe("x-access-2");
    expect(decryptSecret((await db.socialAccount.findUniqueOrThrow({ where: { id: account.id } })).encryptedRefreshToken!)).toBe("x-refresh-2");
  });

  it("uses the token another job just refreshed instead of expiring the account", async () => {
    const account = await xAccount({ tokenExpiresAt: new Date(Date.now() + 60_000), refresh: "x-refresh-0" });
    // Two jobs read the account at the same time; the first refresh spends x-refresh-0.
    expect(await ensureAccessToken(account)).toBe("x-access-1");
    expect(await ensureAccessToken(account)).toBe("x-access-1");
    expect((await db.socialAccount.findUniqueOrThrow({ where: { id: account.id } })).connectionStatus).toBe("connected");
  });

  it("marks the account expired when X refuses the refresh token", async () => {
    const account = await xAccount({ tokenExpiresAt: new Date(Date.now() - 1000), refresh: "revoked-at-x" });
    await expect(ensureAccessToken(account)).rejects.toThrow(/expired/i);
    expect((await db.socialAccount.findUniqueOrThrow({ where: { id: account.id } })).connectionStatus).toBe("expired");
  });
});

describe("X profile", () => {
  it("returns the signed-in user as one account", async () => {
    expect(await fetchProfile("x", "x-access-1")).toEqual([
      { platformAccountId: fake.user.id, username: "acmebakery", displayName: "Acme Bakery", accountType: "user", imageUrl: "https://pbs.twimg.com/profile_images/1/avatar_200x200.jpg" },
    ]);
    const call = fake.calls[0]!;
    expect(call.url).toBe("https://api.x.com/2/users/me?user.fields=profile_image_url,username,name");
    expect(call.auth).toBe("Bearer x-access-1");
    fake.failNext("me", { status: 401, body: { title: "Unauthorized", detail: "Unauthorized" } });
    await expect(fetchProfile("x", "bad")).rejects.toMatchObject({ kind: "auth" });
  });
});

describe("X post length", () => {
  it("counts like X: links 23, emoji and CJK 2", () => {
    expect(xTextLength("hello")).toBe(5);
    expect(xTextLength("Order at https://example.com/a/very/long/path?with=query")).toBe(9 + 23);
    expect(xTextLength("see rapdfly.com")).toBe(4 + 23);
    expect(xTextLength("🍞")).toBe(2);
    expect(xTextLength("👩‍🍳")).toBe(2);
    expect(xTextLength("パン")).toBe(4);
    expect(xTextLength("café")).toBe(4);
  });

  it("flags posts over 280 as X counts them, and too many photos", () => {
    const emoji = validateForPlatform({ platform: "x", format: "post", caption: "🍞".repeat(141), hashtags: [], mediaCount: 0 });
    expect(emoji.find((v) => v.level === "error")?.message).toBe("Caption is 282 characters as X counts them; X allows 280.");
    const fine = validateForPlatform({ platform: "x", format: "post", caption: `${"a".repeat(250)} https://example.com/${"p".repeat(60)}`, hashtags: [], mediaCount: 0 });
    expect(fine.filter((v) => v.level === "error")).toEqual([]);
    const five = Array.from({ length: 5 }, () => ({ mimeType: "image/png" }));
    const many = validateForPlatform({ platform: "x", format: "post", caption: "hi", hashtags: [], mediaCount: 5, media: five, direct: true });
    expect(many.some((v) => v.level === "error" && /up to 4 photos/.test(v.message))).toBe(true);
  });
});

describe("X publishing", () => {
  it("posts text and returns X's post ID and link", async () => {
    const account = await xAccount();
    const r = await publishToX({ account, token: "x-access-0", text: "Fresh sourdough at 7am #bakery", media: [] });
    expect(fake.tweets).toHaveLength(1);
    expect(fake.tweets[0]!.body).toEqual({ text: "Fresh sourdough at 7am #bakery" });
    expect(fake.tweets[0]!.auth).toBe("Bearer x-access-0");
    expect(r).toEqual({ id: fake.tweets[0]!.id, url: `https://x.com/acmebakery/status/${fake.tweets[0]!.id}` });
  });

  it("uploads up to 4 photos first (converting types X doesn't take), then posts with their media IDs", async () => {
    const account = await xAccount();
    const assets = [await photo("png"), await photo("webp"), await photo("tiff", "scan.tiff"), await photo("jpeg")];
    await publishToX({ account, token: "x-access-0", text: "Four loaves", media: assets.map((a, i) => asMedia(a, i === 0 ? "A sourdough loaf" : undefined)) });
    expect(fake.uploads.map((u) => [u.contentType, u.category])).toEqual([
      ["image/png", "tweet_image"],
      ["image/webp", "tweet_image"],
      ["image/jpeg", "tweet_image"],
      ["image/jpeg", "tweet_image"],
    ]);
    expect(fake.uploads[0]!.bytes).toBe(assets[0]!.sizeBytes);
    expect(fake.tweets[0]!.body).toEqual({ text: "Four loaves", media: { media_ids: fake.uploads.map((u) => u.id) } });
    expect(fake.metadata).toEqual([{ id: fake.uploads[0]!.id, metadata: { alt_text: { text: "A sourdough loaf" } } }]);
  });

  it("refuses what X can't take before uploading anything", async () => {
    const account = await xAccount();
    const p = await photo("png");
    await expect(publishToX({ account, token: "t", text: "x", media: Array.from({ length: 5 }, () => asMedia(p)) })).rejects.toMatchObject({ kind: "client", message: expect.stringMatching(/up to 4 photos/) });
    await expect(publishToX({ account, token: "t", text: "x", media: [{ storagePath: "a.mp4", mimeType: "video/mp4", sizeBytes: 10, fileName: "a.mp4" }] })).rejects.toMatchObject({ kind: "client", message: expect.stringMatching(/reminder/) });
    await expect(publishToX({ account, token: "t", text: "🍞".repeat(141), media: [] })).rejects.toMatchObject({ kind: "client", message: expect.stringMatching(/282 characters/) });
    const noMedia = await xAccount({ scopes: ["tweet.read", "users.read", "tweet.write"] });
    await expect(publishToX({ account: noMedia, token: "t", text: "x", media: [asMedia(p)] })).rejects.toMatchObject({ kind: "permission", message: expect.stringMatching(/media\.write/) });
    const readOnly = await xAccount({ scopes: ["tweet.read", "users.read"] });
    await expect(publishToX({ account: readOnly, token: "t", text: "x", media: [] })).rejects.toMatchObject({ kind: "permission" });
    expect(fake.calls).toHaveLength(0);
  });

  it("gives video posts, and photo posts without media.write, a reminder instead", async () => {
    const account = await xAccount();
    expect(publishRouteFor(account, "post", []).mode).toBe("direct");
    expect(publishRouteFor(account, "post", [{ mimeType: "image/png" }]).mode).toBe("direct");
    expect(publishRouteFor(account, "post", [{ mimeType: "video/mp4" }]).mode).toBe("reminder");
    expect(publishRouteFor(account, "thread", []).mode).toBe("reminder");
    const noMedia = await xAccount({ scopes: ["tweet.read", "users.read", "tweet.write", "offline.access"] });
    expect(publishRouteFor(noMedia, "post", []).mode).toBe("direct");
    expect(publishRouteFor(noMedia, "post", [{ mimeType: "image/png" }])).toMatchObject({ mode: "reminder", reason: expect.stringMatching(/media\.write/) });
    const noPost = await xAccount({ scopes: ["tweet.read", "users.read"] });
    expect(publishRouteFor(noPost, "post", []).mode).toBe("reminder");
  });

  async function publishFails(item: { caption: string; mediaAssetIds?: string[] }) {
    const account = await xAccount();
    const content = await db.contentItem.create({
      data: { workspaceId, createdById: userId, socialAccountId: account.id, caption: item.caption, format: "post", status: "publishing", mediaAssetIds: JSON.stringify(item.mediaAssetIds ?? []) },
    });
    const err = await publishContent(account, content, `key-${content.id}`).then(() => null, (e: unknown) => e);
    expect(err).toBeInstanceOf(PublishError);
    return { err: err as PublishError, account: await db.socialAccount.findUniqueOrThrow({ where: { id: account.id } }) };
  }

  it("401: not retryable, and the account is marked for reconnecting", async () => {
    fake.failNext("tweets", { status: 401, body: { title: "Unauthorized", detail: "Unauthorized" } });
    const { err, account } = await publishFails({ caption: "401 post" });
    expect(err).toMatchObject({ retryable: false, code: "x_auth" });
    expect(account).toMatchObject({ connectionStatus: "expired", lastError: expect.stringMatching(/Reconnect/) });
  });

  it("403: not retryable, with X's reason", async () => {
    fake.failNext("tweets", { status: 403, body: { title: "Forbidden", detail: "You are not allowed to create a Tweet with duplicate content.", type: "about:blank", status: 403 } });
    const { err, account } = await publishFails({ caption: "Duplicate" });
    expect(err).toMatchObject({ retryable: false, code: "x_permission", message: "X refused the request: You are not allowed to create a Tweet with duplicate content." });
    expect(account.connectionStatus).toBe("connected");
  });

  it("429: retryable, after the rate-limit window resets", async () => {
    const reset = Math.floor(Date.now() / 1000) + 900;
    fake.failNext("tweets", { status: 429, body: { title: "Too Many Requests", detail: "Too Many Requests" }, headers: { "x-rate-limit-reset": String(reset), "x-rate-limit-remaining": "0" } });
    const { err } = await publishFails({ caption: "Busy" });
    expect(err).toMatchObject({ retryable: true, code: "x_rate_limit" });
    expect(err.retryAfterMs).toBeGreaterThan(890_000);
    expect(err.retryAfterMs).toBeLessThanOrEqual(900_000);
  });

  it("reads the daily per-user limit's reset when that's the one used up", () => {
    const now = 1_800_000_000_000;
    const h = (o: Record<string, string>) => new Headers(o);
    expect(xRetryAfterMs(h({ "x-rate-limit-reset": String(now / 1000 + 60), "x-user-limit-24hour-remaining": "0", "x-user-limit-24hour-reset": String(now / 1000 + 7200) }), now)).toBe(7200_000);
    expect(xRetryAfterMs(h({ "x-rate-limit-reset": String(now / 1000 + 60), "x-user-limit-24hour-remaining": "12" }), now)).toBe(60_000);
    expect(xRetryAfterMs(h({ "retry-after": "30" }), now)).toBe(30_000);
    expect(xRetryAfterMs(h({}), now)).toBeNull();
    expect(xRetryAfterMs(h({ "x-rate-limit-reset": String(now / 1000 + 9 * 86400) }), now)).toBe(24 * 3600_000);
  });

  it("5xx and a photo upload that times out: retryable, and nothing was posted", async () => {
    fake.failNext("tweets", { status: 503, body: { title: "Service Unavailable" } });
    expect((await publishFails({ caption: "Down" })).err).toMatchObject({ retryable: true, code: "x_server" });

    const p = await photo("png");
    fake.failNext("upload", "timeout");
    const { err } = await publishFails({ caption: "Slow upload", mediaAssetIds: [p.id] });
    expect(err).toMatchObject({ retryable: true, code: "x_server", message: expect.stringMatching(/Nothing was posted/) });
    expect(fake.tweets).toHaveLength(0);
  });

  it("a timeout after sending the post is not retried, so X never gets it twice", async () => {
    fake.failNext("tweets", "timeout");
    const { err } = await publishFails({ caption: "Maybe posted" });
    expect(err).toMatchObject({ retryable: false, code: "x_client", message: expect.stringMatching(/Check the X profile before retrying/) });
  });

  it("publishes a scheduled post with a photo end-to-end through the job runner, refreshing the token first", async () => {
    const account = await xAccount({ tokenExpiresAt: new Date(Date.now() + 60_000), refresh: "x-refresh-0" });
    const p = await photo("png");
    const when = new Date(Date.now() - 1000);
    const item = await db.contentItem.create({
      data: { workspaceId, createdById: userId, socialAccountId: account.id, caption: "Launch day", cta: "Order by 6pm", hashtags: '["sourdough"]', format: "post", status: "scheduled", scheduledAt: when, mediaAssetIds: JSON.stringify([p.id]), altText: "A loaf" },
    });
    await enqueue("publish_content", `publish:${item.id}:${when.toISOString()}`, { contentId: item.id, scheduledAt: when.toISOString() });
    await runDueJobs();
    const tweet = fake.tweets[0]!;
    expect(tweet.body).toEqual({ text: "Launch day\n\nOrder by 6pm\n\n#sourdough", media: { media_ids: [fake.uploads[0]!.id] } });
    expect(tweet.auth).toBe("Bearer x-access-1");
    const after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after).toMatchObject({ status: "published", platformPostId: tweet.id, publishedUrl: `https://x.com/acmebakery/status/${tweet.id}` });
  });
});

describe("X account capabilities", () => {
  it("publishes directly, says threads and videos get reminders, and is honest about analytics", () => {
    const a = { platform: "x", accountType: "user", isDemo: false, connectionStatus: "connected", grantedScopes: ALL_SCOPES, tokenExpiresAt: new Date(Date.now() + 7200_000), hasRefreshToken: true };
    const c = Object.fromEntries(accountCapabilities(a, { publishingVerified: true }).map((x) => [x.key, x]));
    expect(c.publishing).toMatchObject({ summary: "Direct", level: "partial", reason: expect.stringMatching(/Single post posts publish automatically.*Thread, Video posts get a reminder.*up to 4 photos/) });
    expect(c.analytics).toMatchObject({ level: "no", summary: "Not yet", reason: expect.stringMatching(/isn't built yet/) });
    const noPost = Object.fromEntries(accountCapabilities({ ...a, grantedScopes: ["tweet.read"] }, { publishingVerified: true }).map((x) => [x.key, x]));
    expect(noPost.publishing!.reason).toMatch(/tweet\.write/);
  });
});

describe("X disconnect", () => {
  it("revokes the refresh token (or the access token) at X as a confidential client", () => {
    const r = revokeRequest("x", "acc", "ref")!;
    expect(r.url).toBe("https://api.x.com/2/oauth2/revoke");
    expect(r.init.method).toBe("POST");
    expect((r.init.headers as Record<string, string>).Authorization).toBe(`Basic ${Buffer.from("x-test-client:x-test-secret").toString("base64")}`);
    expect(Object.fromEntries(new URLSearchParams(String(r.init.body)))).toEqual({ token: "ref", token_type_hint: "refresh_token" });
    expect(Object.fromEntries(new URLSearchParams(String(revokeRequest("x", "acc")!.init.body)))).toEqual({ token: "acc", token_type_hint: "access_token" });
  });

  it("withdraws access at X when the account is disconnected", async () => {
    const account = await xAccount({ token: "x-access-solo", refresh: "x-refresh-solo" });
    expect(await revokeAccountAccess(account)).toBe("revoked");
    expect(fake.revoked).toEqual([{ token: "x-refresh-solo", hint: "refresh_token" }]);

    fake.failNext("revoke", { status: 503, body: {} });
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(await revokeAccountAccess(await xAccount({ token: "x-access-revoke-down" }))).toBe("failed");
    warn.mockRestore();
    expect(await revokeAccountAccess(await xAccount({ token: "x-access-revoke-up" }), fetch)).toBe("revoked");
  });

  it("keeps a token another account in the workspace still uses", async () => {
    const a = await xAccount({ token: "x-shared" });
    await xAccount({ token: "x-shared" });
    expect(await revokeAccountAccess(a)).toBe("shared");
    expect(fake.revoked).toEqual([]);
  });
});

// XError is what the adapter maps; make sure the class keeps its retry semantics.
describe("XError", () => {
  it("retries rate limits and server errors only", () => {
    expect(new XError("m", "rate_limit", 429).retryable).toBe(true);
    expect(new XError("m", "server", 503).retryable).toBe(true);
    for (const kind of ["auth", "permission", "client"] as const) expect(new XError("m", kind, 400).retryable).toBe(false);
  });
});
