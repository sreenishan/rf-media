import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import { db } from "@/lib/db";
import { appSecretProof, decryptSecret, encryptSecret } from "@/lib/crypto";
import { toJson } from "@/lib/json";
import { enqueue } from "@/lib/jobs/queue";
import { runDueJobs } from "@/lib/jobs/runner";
import { renewAccess } from "@/lib/integrations/tokens";
import { parseTokenStatus } from "@/lib/integrations/instagram-parse";
import { FakeFacebook, graphError as fbError } from "./helpers/fake-facebook";
import { FakeInstagram, graphError as igError } from "./helpers/fake-instagram";

/**
 * Keeping Meta access from lapsing (audit B1). Each account's sync job, queued when it's connected and
 * then daily, swaps a Facebook person's 60-day token for the Page's own token, which never expires, and
 * renews Instagram tokens set to last 60 days. Only a token Meta refuses marks the account expired.
 * Facebook and Instagram are replaced by tests/helpers/fake-facebook.ts and fake-instagram.ts.
 */
const DAY = 86400_000;
const FB_SCOPES = ["pages_show_list", "pages_read_engagement", "pages_manage_posts"];
const IG_SCOPES = ["instagram_basic", "instagram_manage_insights", "instagram_content_publish"];

let workspaceId: string;
let userId: string;

beforeAll(async () => {
  const u = await db.user.create({ data: { email: `renewal${Date.now()}@example.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
  userId = u.id;
  const ws = await db.workspace.create({ data: { name: "Token Renewal Bakery", ownerUserId: u.id } });
  workspaceId = ws.id;
  await db.workspaceMember.create({ data: { workspaceId, userId, role: "owner" } });
  await db.subscription.create({ data: { workspaceId, planId: "growth", status: "trialing", currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 14 * DAY) } });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

let n = 0;
/** A connected account storing `token`, which expires `expiresInMs` from now (null: never). */
async function connected(platform: "facebook" | "instagram", token: string, expiresInMs: number | null) {
  n++;
  return db.socialAccount.create({
    data: {
      workspaceId,
      platform,
      platformAccountId: `${platform === "facebook" ? "10203" : "1784"}${Date.now()}${n}`,
      username: `renewal-${n}`,
      displayName: `Renewal ${platform} ${n}`,
      accountType: platform === "facebook" ? "page" : "business",
      isDemo: false,
      connectionStatus: "connected",
      grantedScopes: toJson(platform === "facebook" ? FB_SCOPES : IG_SCOPES),
      encryptedAccessToken: encryptSecret(token),
      tokenExpiresAt: expiresInMs === null ? null : new Date(Date.now() + expiresInMs),
    },
  });
}

/** Runs the account's sync job, as the scheduler does. */
async function sync(accountId: string) {
  await db.job.deleteMany({ where: { type: "sync_account", status: { in: ["queued", "running"] } } });
  await enqueue("sync_account", `sync:${accountId}:${Date.now()}:${n++}`, { socialAccountId: accountId }, { workspaceId });
  const [result] = await runDueJobs(5, { types: ["sync_account"] });
  return result!.outcome;
}

async function stored(accountId: string) {
  const a = await db.socialAccount.findUniqueOrThrow({ where: { id: accountId } });
  return { ...a, token: a.encryptedAccessToken ? decryptSecret(a.encryptedAccessToken) : null };
}

const reconnectNotices = (displayName: string) =>
  db.notification.findMany({ where: { workspaceId, type: "account_reconnect", body: { contains: displayName } } });

/** Everything written to the server log while `fn` runs. */
async function logged(fn: () => Promise<unknown>) {
  const lines: string[] = [];
  for (const level of ["log", "info", "warn", "error"] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void lines.push(args.map(String).join(" ")));
  }
  await fn();
  return lines.join("\n");
}

describe("reading debug_token for renewing", () => {
  it("reads whether Meta accepts the token, its kind and expiry, counting only an explicit refusal", () => {
    expect(parseTokenStatus({ data: { is_valid: false, type: "page", expires_at: 0 } })).toEqual({ valid: false, type: "PAGE", expiresAt: undefined });
    expect(parseTokenStatus({ data: { type: "SYSTEM_USER", expires_at: 1800000000 } })).toEqual({ valid: true, type: "SYSTEM_USER", expiresAt: new Date(1800000000_000) });
    expect(() => parseTokenStatus({ error: { code: 190 } })).toThrow(/didn't describe the token/);
  });

  it("signs the token with the app secret for appsecret_proof", () => {
    expect(appSecretProof("a-token", "a-secret")).toBe(createHmac("sha256", "a-secret").update("a-token").digest("hex"));
  });
});

// ------------------------------------------------------------------ Facebook Pages

describe("keeping a Facebook Page connected", () => {
  let fake: FakeFacebook;
  beforeEach(() => {
    fake = new FakeFacebook().install();
  });

  async function fbPage(token: string, expiresInMs: number | null) {
    const page = await connected("facebook", token, expiresInMs);
    fake.pageId = page.platformAccountId;
    return page;
  }

  async function publishNow(accountId: string) {
    await db.job.deleteMany({ where: { type: "publish_content", status: { in: ["queued", "running"] } } });
    const when = new Date(Date.now() - 1000);
    const item = await db.contentItem.create({
      data: { workspaceId, createdById: userId, socialAccountId: accountId, caption: `Fresh rye ${n++}`, hashtags: "[]", format: "post", status: "scheduled", scheduledAt: when },
    });
    await enqueue("publish_content", `publish:${item.id}:${when.toISOString()}`, { contentId: item.id, scheduledAt: when.toISOString() }, { workspaceId });
    await runDueJobs(5, { types: ["publish_content"] });
    return db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
  }

  it("swaps the person's 60-day token for the Page's own token, which never expires, then publishes with it", async () => {
    const page = await fbPage(fake.userToken, 59 * DAY);
    expect(await sync(page.id)).toBe("profile verified");
    const after = await stored(page.id);
    expect(after).toMatchObject({ token: fake.pageToken, tokenExpiresAt: null, connectionStatus: "connected" });
    // Asked for with the person's token, and confirmed as never expiring before it replaced it.
    expect(fake.tokensFor(`/${fake.pageId}`)).toEqual([fake.userToken]);
    expect(fake.calls.find((c) => c.url.pathname.endsWith("/debug_token"))!.url.searchParams.get("input_token")).toBe(fake.pageToken);

    // Publishing uses the stored Page token as it is: no Page token is asked for any more.
    fake.calls = [];
    expect(await publishNow(page.id)).toMatchObject({ status: "published", platformPostId: fake.posts[0]!.id });
    expect(fake.tokensFor("/feed")).toEqual([fake.pageToken]);
    expect(fake.calls.some((c) => c.url.searchParams.get("fields") === "access_token")).toBe(false);
    // Nothing more to renew on later syncs.
    fake.calls = [];
    const log = await logged(async () => expect(await sync(page.id)).toBe("profile verified"));
    expect(fake.calls).toHaveLength(0);
    // The log says so, so no one has to read the database to know the Page can't lapse.
    expect(log).toContain(`[tokens] Facebook Page access for account ${page.id} left as is: the stored token never expires`);
  });

  it("still publishes with a person's token the sync hasn't swapped yet, asking for the Page's token first", async () => {
    const page = await fbPage(fake.userToken, 59 * DAY);
    expect(await publishNow(page.id)).toMatchObject({ status: "published" });
    expect(fake.tokensFor("/me")).toEqual([fake.userToken]);
    expect(fake.tokensFor("/feed")).toEqual([fake.pageToken]);
  });

  it("swaps a short-lived person's token (the long-lived swap failed when connecting) for a long-lived one first", async () => {
    const page = await fbPage("short-user-token", 3600_000);
    await sync(page.id);
    const swap = fake.calls.find((c) => c.url.searchParams.get("grant_type") === "fb_exchange_token")!;
    expect(swap.url.searchParams.get("fb_exchange_token")).toBe("short-user-token");
    expect(await stored(page.id)).toMatchObject({ token: fake.pageToken, tokenExpiresAt: null, connectionStatus: "connected" });
  });

  it("keeps the person's token when the Page's token would expire too", async () => {
    fake.pageTokenExpires = true;
    const page = await fbPage(fake.userToken, 59 * DAY);
    const log = await logged(() => sync(page.id));
    const after = await stored(page.id);
    expect(after).toMatchObject({ token: fake.userToken, tokenExpiresAt: page.tokenExpiresAt, connectionStatus: "connected" });
    expect(log).toContain(`access for account ${page.id} kept (expires ${page.tokenExpiresAt!.toISOString()}): the Page's own token would expire too`);
    for (const token of [fake.userToken, fake.pageToken]) expect(log).not.toContain(token);
  });

  it("marks the Page expired and tells the owners only when Facebook refuses the person's token", async () => {
    const page = await fbPage(fake.userToken, 59 * DAY);
    fake.failNext("page_token", fbError(401, 190, "Error validating access token: The session has been invalidated because the user changed their password."));
    expect(await sync(page.id)).toBe("expired");
    const after = await stored(page.id);
    expect(after).toMatchObject({ connectionStatus: "expired", lastError: expect.stringMatching(/Reconnect the Page/) });
    expect(await reconnectNotices(page.displayName)).toHaveLength(1);
  });

  it("stays connected when Facebook is briefly unavailable, logging no token, and swaps the token on a later sync", async () => {
    const page = await fbPage(fake.userToken, 59 * DAY);
    fake.failNext("page_token", fbError(500, 2, "An unexpected error has occurred. Please retry your request later."));
    const log = await logged(() => sync(page.id));
    expect(log).toMatch(/couldn't renew Facebook Page access .* will retry on the next sync/);
    for (const token of [fake.userToken, fake.pageToken, "meta-test-secret"]) expect(log).not.toContain(token);
    expect(await stored(page.id)).toMatchObject({ token: fake.userToken, connectionStatus: "connected" });
    expect(await reconnectNotices(page.displayName)).toHaveLength(0);

    await sync(page.id);
    expect(await stored(page.id)).toMatchObject({ token: fake.pageToken, tokenExpiresAt: null });
  });

  it("stays connected when the person no longer manages the Page: publishing says why, and a later sync swaps the token once they do", async () => {
    const page = await fbPage(fake.userToken, 59 * DAY);
    fake.pageAccess = false;
    await logged(() => sync(page.id));
    expect(await stored(page.id)).toMatchObject({ token: fake.userToken, connectionStatus: "connected" });
    fake.pageAccess = true;
    await sync(page.id);
    expect(await stored(page.id)).toMatchObject({ token: fake.pageToken, tokenExpiresAt: null });
  });

  it("leaves a token that has already expired to the reconnect flow: it can't be swapped any more", async () => {
    const page = await fbPage(fake.userToken, -60_000);
    expect(await sync(page.id)).toBe("expired");
    expect(fake.calls).toHaveLength(0);
    expect(await stored(page.id)).toMatchObject({ connectionStatus: "expired" });
  });
});

// ------------------------------------------------------------------ Instagram

describe("keeping an Instagram account connected", () => {
  let fake: FakeInstagram;
  beforeEach(() => {
    fake = new FakeInstagram().install();
  });

  const renewalCalls = () =>
    fake.calls.filter((c) => c.url.pathname.endsWith("/debug_token") || c.url.pathname.endsWith("/system_user_access_tokens") || c.url.searchParams.get("set_token_expires_in_60_days"));

  it("leaves a token that never expires alone (Meta's default for Unified login)", async () => {
    const account = await connected("instagram", "system-user-token", null);
    const log = await logged(async () => expect(await renewAccess(account)).toBe(account));
    expect(fake.calls).toHaveLength(0);
    expect(log).toContain(`[tokens] Instagram access for account ${account.id} left as is: the stored token never expires`);
  });

  it("renews a 60-day system-user token once under 50 days are left, then syncs with the new one", async () => {
    fake.systemUserTokenDays = 60;
    const account = await connected("instagram", "system-user-token", 45 * DAY);
    expect(await sync(account.id)).toMatch(/^synced/);
    const refresh = fake.calls.find((c) => c.url.searchParams.get("set_token_expires_in_60_days") === "true")!;
    expect(Object.fromEntries(refresh.url.searchParams)).toEqual({
      client_id: "meta-test-app",
      client_secret: "meta-test-secret",
      grant_type: "fb_exchange_token",
      set_token_expires_in_60_days: "true",
      fb_exchange_token: "system-user-token",
    });
    const after = await stored(account.id);
    expect(after).toMatchObject({ token: "system-user-token-2", connectionStatus: "connected" });
    expect(Math.abs(after.tokenExpiresAt!.getTime() - (Date.now() + 60 * DAY))).toBeLessThan(60_000);
    // The import that followed used the new token.
    expect(fake.calls.filter((c) => c.url.searchParams.get("access_token") === "system-user-token-2").length).toBeGreaterThan(0);
  });

  it("doesn't renew while more than 50 days are left", async () => {
    fake.systemUserTokenDays = 60;
    const account = await connected("instagram", "system-user-token", 55 * DAY);
    await sync(account.id);
    expect(renewalCalls()).toEqual([]);
    expect((await stored(account.id)).token).toBe("system-user-token");
  });

  it("renews with Meta's token management API when the system-user refresh is refused", async () => {
    fake.systemUserTokenDays = 60;
    fake.clientBusinessId = "880011223344";
    fake.failNext("refresh", igError(400, 100, undefined, "Unsupported request"));
    const account = await connected("instagram", "system-user-token", 45 * DAY);
    await sync(account.id);
    const made = fake.calls.find((c) => c.url.pathname === "/v27.0/880011223344/system_user_access_tokens")!;
    const sent = new URLSearchParams(made.body ?? "");
    expect(made.method).toBe("POST");
    expect(sent.get("access_token")).toBe("system-user-token");
    expect(sent.get("appsecret_proof")).toBe(createHmac("sha256", "meta-test-secret").update("system-user-token").digest("hex"));
    expect(sent.get("set_token_expires_in_60_days")).toBe("true");
    const after = await stored(account.id);
    expect(after.token).toBe("system-user-token-2");
    expect(after.tokenExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 59 * DAY);
  });

  it("only changes the stored date when Meta says the token doesn't expire after all", async () => {
    const account = await connected("instagram", "system-user-token", 45 * DAY);
    await sync(account.id);
    expect(await stored(account.id)).toMatchObject({ token: "system-user-token", tokenExpiresAt: null });
    expect(fake.renewedTokens).toEqual([]);
  });

  it("keeps a person's token (configurations issuing user tokens), which nothing renews, and warns a week ahead", async () => {
    const account = await connected("instagram", "long-user-token", 5 * DAY);
    await sync(account.id);
    expect(fake.renewedTokens).toEqual([]);
    expect(fake.calls.some((c) => c.url.searchParams.get("set_token_expires_in_60_days"))).toBe(false);
    expect(await stored(account.id)).toMatchObject({ token: "long-user-token", connectionStatus: "connected" });
    const [notice] = await reconnectNotices(account.displayName);
    expect(notice).toMatchObject({ title: "Reconnect Instagram soon" });
  });

  it("marks the account expired and tells the owners only when Meta no longer accepts the token", async () => {
    fake.systemUserTokenDays = 60;
    fake.revokedTokens.add("system-user-token");
    const account = await connected("instagram", "system-user-token", 45 * DAY);
    expect(await sync(account.id)).toBe("expired");
    expect(await stored(account.id)).toMatchObject({ connectionStatus: "expired", lastError: expect.stringMatching(/Reconnect the account/) });
    expect(await reconnectNotices(account.displayName)).toHaveLength(1);
  });

  it("keeps the token when Meta is unavailable, logging no token, and renews it on a later sync", async () => {
    fake.systemUserTokenDays = 60;
    fake.failNext("debug", igError(500, 2, undefined, "Service temporarily unavailable"));
    const account = await connected("instagram", "system-user-token", 45 * DAY);
    const log = await logged(() => sync(account.id));
    expect(log).toMatch(/couldn't renew Instagram access .* will retry on the next sync/);
    for (const token of ["system-user-token", "meta-test-secret"]) expect(log).not.toContain(token);
    expect(await stored(account.id)).toMatchObject({ token: "system-user-token", connectionStatus: "connected" });
    expect(await reconnectNotices(account.displayName)).toHaveLength(0);

    await sync(account.id);
    expect((await stored(account.id)).token).toBe("system-user-token-2");
  });

  it("keeps the token when neither renewal works, for the next sync to try again", async () => {
    fake.systemUserTokenDays = 60;
    fake.failNext("refresh", igError(400, 100, undefined, "Unsupported request"));
    fake.failNext("token_api", igError(403, 200, undefined, "Requires business_management permission"));
    fake.clientBusinessId = "880011223344";
    const account = await connected("instagram", "system-user-token", 45 * DAY);
    const log = await logged(() => sync(account.id));
    expect(log).toMatch(/couldn't renew Instagram access/);
    expect(await stored(account.id)).toMatchObject({ token: "system-user-token", connectionStatus: "connected" });
  });
});
