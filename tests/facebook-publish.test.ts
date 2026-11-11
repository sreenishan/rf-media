import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import type { MediaAsset } from "@prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { encryptSecret } from "@/lib/crypto";
import { parseJson, toJson } from "@/lib/json";
import { putObject, putObjectAt, variantPath } from "@/lib/media";
import { mapLimit } from "@/lib/concurrency";
import { runDueJobs } from "@/lib/jobs/runner";
import { scheduleAt } from "@/lib/content-schedule";
import { validateForPlatform } from "@/lib/ai/review";
import { publishRouteFor } from "@/lib/integrations/adapters";
import { buildAuthorizeUrl, exchangeCode, fetchProfile, integrationStatus } from "@/lib/integrations/oauth";
import { accountCapabilities } from "@/lib/account-capabilities";
import { FB_TIME_LIMITS, FacebookError, publishToFacebook, type FbTimeLimits } from "@/lib/integrations/facebook";
import { facebookMediaIssues, fbPostType, parseFbPublishState, parsePages, parseRecent, safePostUrl, type FbPublishState } from "@/lib/integrations/facebook-parse";
import { GET as mediaLink } from "@/app/api/media-link/route";
import { FakeFacebook, graphError } from "./helpers/fake-facebook";

/**
 * Facebook Page publishing end to end: the real scheduler, adapter, storage links, photo conversion
 * and database, with only Facebook replaced (tests/helpers/fake-facebook.ts). Publishing is switched
 * on for Facebook in the test environment (vitest.config.ts).
 */
const ALL_SCOPES = ["pages_show_list", "pages_read_engagement", "pages_manage_posts", "publish_video"];
const photo = (mimeType = "image/jpeg") => ({ mimeType });
const video = () => ({ mimeType: "video/mp4" });
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs `fn` with some settings changed, as if the deployment had them, then puts them back. */
function withEnv(patch: Record<string, string | undefined>, fn: () => void) {
  const e = env as Record<string, unknown>;
  const before = Object.keys(patch).map((k) => ({ k, had: k in e, value: e[k] }));
  Object.assign(e, patch);
  try {
    fn();
  } finally {
    for (const { k, had, value } of before) {
      if (had) e[k] = value;
      else delete e[k];
    }
  }
}

describe("Facebook publishing rules", () => {
  it("makes no media a text post, one photo a photo post, several photos one post, and one video a video post", () => {
    expect(fbPostType("post", [])).toEqual({ type: "text" });
    expect(fbPostType("post", [photo()])).toEqual({ type: "photo" });
    expect(fbPostType("post", [photo(), photo("image/png"), photo()])).toEqual({ type: "album" });
    expect(fbPostType("post", [video()])).toEqual({ type: "video" });
    expect(fbPostType("video", [video()])).toEqual({ type: "video" });
    expect(fbPostType("post", [photo(), video()])).toMatchObject({ error: expect.stringMatching(/can't put a video and other files/) });
    expect(fbPostType("post", [video(), video()])).toMatchObject({ error: expect.stringMatching(/can't put a video and other files/) });
    expect(fbPostType("video", [photo()])).toMatchObject({ error: expect.stringMatching(/single video/) });
  });

  it("blocks mixed media when publishing directly, and only warns for reminders", () => {
    const mixed = [{ ...photo(), fileName: "a.jpg" }, video()];
    expect(facebookMediaIssues("post", mixed, true)[0]!.level).toBe("error");
    expect(facebookMediaIssues("post", mixed, false)[0]!.level).toBe("warning");
    expect(facebookMediaIssues("post", [{ mimeType: "image/gif", fileName: "dance.gif" }], true)).toEqual([{ level: "warning", message: expect.stringMatching(/“dance\.gif” is a GIF/) }]);
    const base = { platform: "facebook", format: "post", caption: "Hi", hashtags: [] as string[], mediaCount: 2, media: mixed };
    expect(validateForPlatform({ ...base, direct: true }).filter((v) => v.level === "error").map((v) => v.message)).toContainEqual(expect.stringMatching(/video and other files/));
    // A Facebook text post needs no media.
    expect(validateForPlatform({ platform: "facebook", format: "post", caption: "Open late today", hashtags: [], mediaCount: 0 }).filter((v) => v.level === "error")).toEqual([]);
  });

  it("reads Pages, saved progress and post links safely", () => {
    expect(parsePages({ data: [{ id: 42, name: "Bakery", tasks: ["CREATE_CONTENT", 3], picture: { data: { url: "https://x.fbcdn.net/p.jpg" } } }, { name: "no id" }] })).toEqual([
      { id: "42", name: "Bakery", pictureUrl: "https://x.fbcdn.net/p.jpg", tasks: ["CREATE_CONTENT"] },
    ]);
    const saved = { contentId: "c1", fingerprint: "f", startedAt: "2026-11-11T10:00:00.000Z", type: "photo" };
    expect(parseFbPublishState(saved, "c1")).toEqual(saved);
    expect(parseFbPublishState(saved, "c2")).toBeNull();
    expect(parseFbPublishState({ ...saved, type: "story" }, "c1")).toBeNull();
    expect(safePostUrl("/1020/videos/9/")).toBe("https://www.facebook.com/1020/videos/9/");
    expect(safePostUrl("https://evil.example/facebook.com")).toBeNull();
    expect(safePostUrl("http://www.facebook.com/1")).toBeNull();
    expect(parseRecent({ data: [{ id: "1_2", message: "Hi", created_time: "2026-11-11T10:00:00+0000" }] }, "message")[0]).toMatchObject({ id: "1_2", text: "Hi", createdAt: Date.parse("2026-11-11T10:00:00Z") });
  });

  it("connects Pages through their Facebook Login for Business configuration, not a list of scopes", () => {
    expect(integrationStatus("facebook")).toMatchObject({ oauthConfigured: true, publishingVerified: true, reason: null });
    expect(integrationStatus("facebook").planned).toBeUndefined();
    const url = new URL(buildAuthorizeUrl("facebook", "state-1"));
    expect(url.origin + url.pathname).toBe("https://www.facebook.com/v27.0/dialog/oauth");
    expect(url.searchParams.get("client_id")).toBe("meta-test-app");
    expect(url.searchParams.get("config_id")).toBe("555000111");
    expect(url.searchParams.has("scope")).toBe(false);
    expect(url.searchParams.get("redirect_uri")).toBe("http://localhost:3000/api/oauth/facebook/callback");
  });

  it("keeps Connect off, and says what's missing, when the Meta app is only set up for Instagram", () => {
    const page = { platform: "facebook", isDemo: false, connectionStatus: "connected", grantedScopes: toJson(ALL_SCOPES), accountType: "page" };
    withEnv({ FACEBOOK_CONFIG_ID: undefined }, () => {
      expect(integrationStatus("facebook")).toEqual({
        platform: "facebook",
        oauthConfigured: false,
        publishingVerified: false,
        reason: "Facebook Pages need their own Facebook Login for Business configuration (FACEBOOK_CONFIG_ID). See docs/facebook-setup.md.",
      });
      expect(() => buildAuthorizeUrl("facebook", "state-1")).toThrow(/not configured/);
      expect(integrationStatus("instagram").oauthConfigured).toBe(true);
      // A Page connected earlier gets reminders rather than publishing through a login that isn't set up.
      expect(publishRouteFor(page, "post", []).mode).toBe("reminder");
    });
    // Without the Meta app at all, the usual message.
    withEnv({ META_APP_ID: undefined }, () => {
      expect(integrationStatus("facebook").reason).toBe("OAuth app credentials are not configured in this environment.");
    });
  });

  it("sends the Page permissions as scopes only when the app uses classic Facebook Login", () => {
    withEnv({ FACEBOOK_CONFIG_ID: undefined, FACEBOOK_LOGIN: "classic" }, () => {
      expect(integrationStatus("facebook")).toMatchObject({ oauthConfigured: true, publishingVerified: true, reason: null });
      const url = new URL(buildAuthorizeUrl("facebook", "state-1"));
      expect(url.searchParams.get("scope")).toBe("pages_show_list,pages_read_engagement,pages_manage_posts,publish_video");
      expect(url.searchParams.has("config_id")).toBe(false);
    });
  });

  it("keeps a whole publish well inside the scheduler's 60-second run", () => {
    const { publishMs, readMs, postMs, photoMs, videoMs } = FB_TIME_LIMITS;
    expect(publishMs).toBeLessThanOrEqual(45_000);
    expect(photoMs).toBeLessThanOrEqual(20_000);
    expect(videoMs).toBeLessThanOrEqual(40_000);
    expect(Math.max(readMs, postMs, photoMs, videoMs)).toBeLessThan(publishMs);
  });

  it("does a few things at a time, keeping results in order, and starts nothing new after a failure", async () => {
    let running = 0;
    let most = 0;
    const out = await mapLimit([40, 5, 30, 1, 10, 20], 4, async (ms, i) => {
      running++;
      most = Math.max(most, running);
      await sleep(ms);
      running--;
      return i * 10;
    });
    expect(out).toEqual([0, 10, 20, 30, 40, 50]);
    expect(most).toBe(4);

    const started: number[] = [];
    let slowDone = false;
    const failing = mapLimit([0, 1, 2, 3, 4], 2, async (n) => {
      started.push(n);
      if (n === 0) throw new Error("refused");
      await sleep(20);
      slowDone = true;
    });
    await expect(failing).rejects.toThrow("refused");
    // The call already running was waited for; the rest never started.
    expect(slowDone).toBe(true);
    expect(started).toEqual([0, 1]);
    expect(await mapLimit([], 4, async () => 1)).toEqual([]);
  });

  it("describes what a connected Page can do", () => {
    const cap = (grantedScopes: string[], uploadsEnabled = true) =>
      accountCapabilities({ platform: "facebook", accountType: "page", isDemo: false, connectionStatus: "connected", grantedScopes, tokenExpiresAt: null, hasRefreshToken: false }, { publishingVerified: true, uploadsEnabled })[0]!;
    expect(cap(ALL_SCOPES)).toMatchObject({ summary: "Direct", level: "partial" });
    expect(cap(ALL_SCOPES).reason).toMatch(/Reel posts get a reminder/);
    expect(cap(["pages_show_list", "pages_manage_posts"]).reason).toMatch(/Videos get a reminder: the publish_video permission/);
    expect(cap(ALL_SCOPES, false).reason).toMatch(/only text posts publish directly/);
    expect(cap(["pages_show_list"])).toMatchObject({ summary: "Reminder only", reason: expect.stringMatching(/pages_manage_posts/) });
  });
});

// ------------------------------------------------------------------ sign-in

describe("connecting a Facebook Page", () => {
  let fake: FakeFacebook;
  beforeEach(() => {
    fake = new FakeFacebook().install();
  });
  afterEach(() => vi.unstubAllGlobals());

  it("swaps the login code for a long-lived token, reads the permissions granted, and lists the Pages", async () => {
    const tokens = await exchangeCode("facebook", "the-code");
    expect(tokens.accessToken).toBe(fake.userToken);
    expect(tokens.scopes).toEqual(ALL_SCOPES);
    expect(tokens.expiresAt!.getTime()).toBeGreaterThan(Date.now() + 50 * 86400_000);
    const exchange = fake.calls.find((c) => c.url.searchParams.get("grant_type") === "fb_exchange_token")!;
    expect(exchange.url.searchParams.get("fb_exchange_token")).toBe("short-user-token");

    expect(await fetchProfile("facebook", tokens.accessToken, tokens.scopes)).toEqual([
      { platformAccountId: fake.pageId, username: fake.pageName, displayName: fake.pageName, accountType: "page", imageUrl: "https://scontent.xx.fbcdn.net/p.jpg" },
    ]);
  });

  it("keeps the short-lived token when the long-lived swap fails, rather than failing the connection", async () => {
    fake.failNext("exchange", graphError(500, 2, "temporary"));
    const tokens = await exchangeCode("facebook", "the-code");
    expect(tokens.accessToken).toBe("short-user-token");
  });
});

// ------------------------------------------------------------------ database-backed

let workspaceId: string;
let user: { id: string; emailVerifiedAt: Date | null };
let fake: FakeFacebook;

beforeAll(async () => {
  const u = await db.user.create({ data: { email: `fbpub${Date.now()}@example.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
  user = { id: u.id, emailVerifiedAt: u.emailVerifiedAt };
  const ws = await db.workspace.create({ data: { name: "FB Publish Bakery", ownerUserId: u.id } });
  workspaceId = ws.id;
  await db.workspaceMember.create({ data: { workspaceId, userId: u.id, role: "owner" } });
  await db.subscription.create({ data: { workspaceId, planId: "growth", status: "trialing", currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 14 * 86400_000) } });
});

beforeEach(() => {
  fake = new FakeFacebook().install();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const actor = () => ({ user, workspace: { id: workspaceId, requireApproval: false } });

let n = 0;
async function fbPage(scopes = ALL_SCOPES) {
  n++;
  const account = await db.socialAccount.create({
    data: {
      workspaceId,
      platform: "facebook",
      platformAccountId: `10203${Date.now()}${n}`,
      username: "Crumb & Co. Bakery",
      displayName: `Crumb & Co. Bakery ${n}`,
      accountType: "page",
      isDemo: false,
      connectionStatus: "connected",
      grantedScopes: toJson(scopes),
      encryptedAccessToken: encryptSecret(fake.userToken),
      tokenExpiresAt: new Date(Date.now() + 59 * 86400_000),
    },
  });
  fake.pageId = account.platformAccountId;
  return account;
}

async function upload(kind: "jpeg" | "webp" | "mp4") {
  const id = randomUUID();
  let data: Buffer;
  if (kind === "mp4") data = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(256)]);
  else if (kind === "webp") data = await sharp({ create: { width: 1200, height: 900, channels: 3, background: "#c85028" } }).webp().toBuffer();
  else data = await sharp({ create: { width: 1080, height: 1080, channels: 3, background: "#c85028" } }).jpeg().toBuffer();
  const mimeType = kind === "mp4" ? "video/mp4" : `image/${kind}`;
  const ext = kind === "jpeg" ? "jpg" : kind;
  const storagePath = await putObject(workspaceId, id, ext, data, mimeType);
  return db.mediaAsset.create({
    data: { id, workspaceId, storagePath, fileName: `upload-${n}.${ext}`, mimeType, sizeBytes: data.length, width: 1080, height: 1080, durationSeconds: kind === "mp4" ? 12 : null, createdById: user.id },
  });
}

let posts = 0;
/** A post scheduled the normal way (all checks), an hour from now. */
async function scheduledPost(accountId: string, media: { id: string }[], extra: { format?: string; altText?: string } = {}) {
  posts++;
  const item = await db.contentItem.create({
    data: {
      workspaceId,
      createdById: user.id,
      socialAccountId: accountId,
      title: `FB post ${posts}`,
      caption: `Fresh sourdough, batch ${posts}`,
      hashtags: toJson(["sourdough"]),
      format: extra.format ?? "post",
      altText: extra.altText ?? "",
      mediaAssetIds: toJson(media.map((m) => m.id)),
      status: "approved",
      approvedAt: new Date(),
    },
  });
  await scheduleAt(actor(), item.id, new Date(Date.now() + 3600_000));
  return item;
}

async function runFor(contentId: string) {
  await db.job.updateMany({ where: { type: "publish_content", idempotencyKey: { startsWith: `publish:${contentId}:` }, status: "queued" }, data: { runAt: new Date(Date.now() - 1000) } });
  await runDueJobs(10);
  return db.contentItem.findUniqueOrThrow({ where: { id: contentId }, include: { publishAttempts: { orderBy: { attemptNumber: "asc" } } } });
}

const caption = (i = posts) => `Fresh sourdough, batch ${i}\n\n#sourdough`;

/** The stored files a post with several photos attached, in the post's order. */
const attachedPaths = (feed: Record<string, string>, count: number) =>
  Array.from({ length: count }, (_, i) => {
    const fbid = (JSON.parse(feed[`attached_media[${i}]`]!) as { media_fbid: string }).media_fbid;
    return new URL(fake.unpublishedPhotos.get(fbid)!.url!).searchParams.get("p");
  });

describe("publishing to a Facebook Page", () => {
  it("publishes a text post with the Page's own token and records the post's ID and link", async () => {
    const page = await fbPage();
    const after = await runFor((await scheduledPost(page.id, [])).id);

    expect(fake.postsTo("/feed")).toEqual([{ message: caption() }]);
    // Posting uses the Page token, never the person's token.
    expect(fake.tokensFor("/feed")).toEqual([fake.pageToken]);
    expect(after).toMatchObject({ status: "published", platformPostId: fake.posts[0]!.id, publishedUrl: `https://www.facebook.com/${fake.pageId}/posts/${fake.posts[0]!.id.split("_")[1]}` });
    expect(after.publishAttempts.map((a) => a.status)).toEqual(["succeeded"]);
    // The attempt stays saved: a retry needs it until the post's ID is stored, and nothing reads it after.
    expect(parseJson<Record<string, unknown>>(after.platformPayload, {}).facebook).toMatchObject({ contentId: after.id, type: "text" });
  });

  it("publishes a photo with its caption and alt text, from a link that serves the file", async () => {
    const page = await fbPage();
    const asset = await upload("jpeg");
    const after = await runFor((await scheduledPost(page.id, [asset], { altText: "A loaf on a board" })).id);

    const [sent] = fake.postsTo("/photos");
    expect(sent).toMatchObject({ caption: caption(), alt_text_custom: "A loaf on a board" });
    expect(sent!.published).toBeUndefined();
    expect(after).toMatchObject({ status: "published", platformPostId: fake.posts[0]!.id });
    const link = new URL(sent!.url!);
    expect(link.searchParams.get("p")).toBe(asset.storagePath);
    expect((await mediaLink(new Request(link))).status).toBe(200);
  });

  it("publishes several photos as one post, in the order chosen", async () => {
    const page = await fbPage();
    const assets = [await upload("jpeg"), await upload("jpeg"), await upload("jpeg")];
    const after = await runFor((await scheduledPost(page.id, assets, { altText: "Three loaves" })).id);

    const uploads = fake.postsTo("/photos");
    expect(uploads).toHaveLength(3);
    expect(uploads.every((u) => u.published === "false" && !u.caption)).toBe(true);
    // The alt text goes with the first photo.
    expect(uploads.filter((u) => u.alt_text_custom).map((u) => [new URL(u.url!).searchParams.get("p"), u.alt_text_custom])).toEqual([[assets[0]!.storagePath, "Three loaves"]]);

    const [feed] = fake.postsTo("/feed");
    expect(feed!.message).toBe(caption());
    expect(attachedPaths(feed!, 3)).toEqual(assets.map((a) => a.storagePath));
    expect(fake.posts).toHaveLength(1);
    expect(after.status).toBe("published");
  });

  it("uploads several photos 4 at a time, and attaches them in the order chosen whatever order they finish in", async () => {
    const page = await fbPage();
    const assets: MediaAsset[] = [];
    for (let i = 0; i < 6; i++) assets.push(await upload("jpeg"));
    // The first photos take longest, so the uploads finish out of order.
    fake.slowNext("photos", 120, 100, 80, 60, 40, 20);
    const after = await runFor((await scheduledPost(page.id, assets)).id);

    expect(after.status).toBe("published");
    expect(fake.maxInFlight.photos).toBe(4);
    const finished = [...fake.unpublishedPhotos.values()].map((p) => new URL(p.url!).searchParams.get("p"));
    expect(finished).not.toEqual(assets.map((a) => a.storagePath));
    expect(attachedPaths(fake.postsTo("/feed")[0]!, 6)).toEqual(assets.map((a) => a.storagePath));
  });

  it("converts a WebP photo to a JPEG first, since Facebook doesn't take WebP", async () => {
    const page = await fbPage();
    const asset = await upload("webp");
    const after = await runFor((await scheduledPost(page.id, [asset])).id);
    expect(after.status).toBe("published");
    const link = new URL(fake.postsTo("/photos")[0]!.url!);
    expect(link.searchParams.get("p")).toBe(asset.storagePath.replace(/\.webp$/, ".fb.jpg"));
    const file = await mediaLink(new Request(link));
    expect(file.headers.get("content-type")).toBe("image/jpeg");
    expect((await sharp(Buffer.from(await file.arrayBuffer())).metadata()).format).toBe("jpeg");
  });

  it("uses the JPEG copy an earlier attempt made instead of converting the photo again", async () => {
    const page = await fbPage();
    const asset = await upload("webp");
    // A copy left by an earlier attempt, made recognisable here (64×48, not the photo's 1200×900).
    const earlier = await sharp({ create: { width: 64, height: 48, channels: 3, background: "#204060" } }).jpeg().toBuffer();
    await putObjectAt(variantPath(asset.storagePath, "fb", "jpg"), earlier, "image/jpeg");
    const after = await runFor((await scheduledPost(page.id, [asset])).id);

    expect(after.status).toBe("published");
    const link = new URL(fake.postsTo("/photos")[0]!.url!);
    expect(link.searchParams.get("p")).toBe(variantPath(asset.storagePath, "fb", "jpg"));
    const sent = Buffer.from(await (await mediaLink(new Request(link))).arrayBuffer());
    expect(sent.equals(earlier)).toBe(true);
  });

  it("publishes a video from a link, with the caption as its description", async () => {
    const page = await fbPage();
    const asset = await upload("mp4");
    const after = await runFor((await scheduledPost(page.id, [asset], { format: "video" })).id);
    const [sent] = fake.postsTo("/videos");
    expect(sent!.description).toBe(caption());
    expect(new URL(sent!.file_url!).searchParams.get("p")).toBe(asset.storagePath);
    expect(after).toMatchObject({ status: "published", platformPostId: fake.posts[0]!.id, publishedUrl: `https://www.facebook.com/${fake.pageId}/videos/${fake.posts[0]!.id}/` });
  });

  it("sends a reminder for videos when the video permission wasn't granted, but still posts photos", async () => {
    const page = await fbPage(["pages_show_list", "pages_read_engagement", "pages_manage_posts"]);
    expect(publishRouteFor(page, "video", [video()])).toMatchObject({ mode: "reminder", reason: expect.stringMatching(/publish_video/) });
    expect(publishRouteFor(page, "post", [photo()]).mode).toBe("direct");
    const after = await runFor((await scheduledPost(page.id, [await upload("mp4")], { format: "video" })).id);
    expect(fake.postsTo("/videos")).toEqual([]);
    expect(after).toMatchObject({ status: "scheduled", publishMode: "reminder" });
    expect(after.publishAttempts.map((a) => a.status)).toEqual(["reminder_sent"]);
  });

  it("sends reminders when the Page's posting permission wasn't granted", async () => {
    const page = await fbPage(["pages_show_list", "pages_read_engagement"]);
    const after = await runFor((await scheduledPost(page.id, [])).id);
    expect(fake.posts).toHaveLength(0);
    expect(after).toMatchObject({ status: "scheduled", publishMode: "reminder" });
  });

  it("never posts twice when Facebook posted but the reply was lost", async () => {
    const page = await fbPage();
    fake.dropNextReply = true;
    const item = await scheduledPost(page.id, []);
    const first = await runFor(item.id);
    expect(fake.posts).toHaveLength(1);
    expect(first.status).toBe("publishing");
    expect(first.publishAttempts.map((a) => a.status)).toEqual(["failed"]);
    expect(parseJson<{ facebook?: { startedAt?: string } }>(first.platformPayload, {}).facebook?.startedAt).toBeTruthy();

    // The retry finds the post among the Page's latest posts instead of posting again.
    const second = await runFor(item.id);
    expect(fake.posts).toHaveLength(1);
    expect(fake.postsTo("/feed")).toHaveLength(1);
    expect(second).toMatchObject({ status: "published", platformPostId: fake.posts[0]!.id });
    expect(second.publishAttempts.map((a) => a.status)).toEqual(["failed", "succeeded"]);
    expect(parseJson<Record<string, unknown>>(second.platformPayload, {}).facebook).toMatchObject({ contentId: item.id });
  });

  it("never posts twice when the run stops after Facebook posted, before the result was saved", async () => {
    const page = await fbPage();
    const item = await scheduledPost(page.id, []);
    // Facebook confirms the post, then the job runner's database write that records it fails (as when
    // the database drops the connection, or the run is stopped at its time limit).
    const count = db.publishAttempt.count.bind(db.publishAttempt);
    let failed = false;
    const write = vi.spyOn(db.publishAttempt, "count").mockImplementation(((args?: { where?: { contentItemId?: string } }) => {
      if (failed || args?.where?.contentItemId !== item.id) return count(args as never);
      failed = true;
      return Promise.reject(new Error("Can't reach database server"));
    }) as never);
    const first = await runFor(item.id).finally(() => write.mockRestore());
    expect(failed).toBe(true);
    expect(fake.posts).toHaveLength(1);
    expect(first).toMatchObject({ status: "publishing", platformPostId: null });
    expect(first.lastError).toMatch(/Retrying automatically/);
    expect(parseJson<{ facebook?: { startedAt?: string } }>(first.platformPayload, {}).facebook?.startedAt).toBeTruthy();

    // The retry finds the post that went live instead of posting it again.
    const second = await runFor(item.id);
    expect(fake.posts).toHaveLength(1);
    expect(fake.postsTo("/feed")).toHaveLength(1);
    expect(second).toMatchObject({ status: "published", platformPostId: fake.posts[0]!.id });
  });

  it("waits a few minutes after an unconfirmed video upload, then finds the video instead of posting it again", async () => {
    const page = await fbPage();
    const item = await scheduledPost(page.id, [await upload("mp4")], { format: "video" });
    fake.dropNextReply = true;
    const before = Date.now();
    const first = await runFor(item.id);
    expect(fake.posts).toHaveLength(1);
    expect(first.status).toBe("publishing");
    expect(first.lastError).toMatch(/didn't confirm the video upload.*Retrying automatically in about 5 minutes/);
    // Not the usual 1 minute: Facebook may still be processing the video, and the check must see it.
    const job = await db.job.findFirstOrThrow({ where: { idempotencyKey: { startsWith: `publish:${item.id}:` } } });
    expect(job.status).toBe("queued");
    expect(job.runAt.getTime() - before).toBeGreaterThanOrEqual(5 * 60_000);

    const second = await runFor(item.id);
    expect(fake.postsTo("/videos")).toHaveLength(1);
    expect(second).toMatchObject({ status: "published", platformPostId: fake.posts[0]!.id });
  });

  it("retries after Facebook is briefly unavailable, posting once", async () => {
    const page = await fbPage();
    fake.failNext("feed", graphError(500, 2, "Service temporarily unavailable", { is_transient: true }));
    const item = await scheduledPost(page.id, []);
    const first = await runFor(item.id);
    expect(first.status).toBe("publishing");
    expect(first.lastError).toMatch(/temporarily unavailable.*Retrying automatically/);
    const second = await runFor(item.id);
    expect(second.status).toBe("published");
    expect(fake.posts).toHaveLength(1);
  });

  it("waits out a rate limit without giving up", async () => {
    const page = await fbPage();
    fake.failNext("feed", graphError(400, 4, "Application request limit reached"));
    const item = await scheduledPost(page.id, []);
    const first = await runFor(item.id);
    expect(first.lastError).toMatch(/rate limit/);
    const job = await db.job.findFirstOrThrow({ where: { idempotencyKey: { startsWith: `publish:${item.id}:` } } });
    expect(job.status).toBe("queued");
    expect((await runFor(item.id)).status).toBe("published");
  });

  it("marks the Page for reconnection when Facebook rejects the token, without retrying", async () => {
    const page = await fbPage();
    fake.failNext("page_token", graphError(401, 190, "Error validating access token: Session has expired"));
    const after = await runFor((await scheduledPost(page.id, [])).id);
    expect(after.status).toBe("failed");
    expect(after.lastError).toMatch(/Reconnect the Page/);
    expect((await db.socialAccount.findUniqueOrThrow({ where: { id: page.id } })).connectionStatus).toBe("expired");
    expect(fake.posts).toHaveLength(0);
  });

  it("explains when the person no longer manages the Page", async () => {
    const page = await fbPage();
    fake.pageAccess = false;
    const after = await runFor((await scheduledPost(page.id, [])).id);
    expect(after.status).toBe("failed");
    expect(after.lastError).toMatch(/still manage it/);
  });

  it("refuses to schedule a post that mixes a video with photos", async () => {
    const page = await fbPage();
    const item = await db.contentItem.create({
      data: { workspaceId, createdById: user.id, socialAccountId: page.id, title: "mixed", caption: "Mixed", hashtags: toJson([]), format: "post", mediaAssetIds: toJson([(await upload("jpeg")).id, (await upload("mp4")).id]), status: "approved", approvedAt: new Date() },
    });
    await expect(scheduleAt(actor(), item.id, new Date(Date.now() + 3600_000))).rejects.toThrow(/video and other files/);
  });
});

// ------------------------------------------------------------------ time limits

describe("Facebook publishing within its time limits", () => {
  /** Limits in the same proportions as the real ones (FB_TIME_LIMITS), short enough for tests. */
  const quick = (over: Partial<FbTimeLimits> = {}): FbTimeLimits => ({ publishMs: 1500, readMs: 300, postMs: 600, photoMs: 600, videoMs: 1200, ...over });

  /** Calls the adapter the way the job runner does, keeping the saved attempt between calls. */
  function publisher(media: MediaAsset[], format = "post") {
    const saved: { state: FbPublishState | null } = { state: null };
    const run = (limits: FbTimeLimits) =>
      publishToFacebook(
        {
          account: { id: "direct-account", platformAccountId: fake.pageId },
          token: fake.userToken,
          contentId: "direct-content",
          format,
          text: "Fresh sourdough, straight from the oven",
          media: media.map((m) => ({ id: m.id, storagePath: m.storagePath, mimeType: m.mimeType, sizeBytes: m.sizeBytes, fileName: m.fileName })),
          state: saved.state,
          saveState: async (state) => {
            saved.state = state;
          },
        },
        limits,
      );
    return { saved, run };
  }
  const failure = (p: Promise<unknown>) => p.then(() => expect.unreachable("published"), (err: unknown) => err as FacebookError);

  it("gives up on a call Facebook doesn't answer in time, keeping the attempt for the retry", async () => {
    const pub = publisher([await upload("jpeg")]);
    fake.slowNext("photos", Infinity);
    const err = await failure(pub.run(quick({ photoMs: 200 })));
    expect(err).toBeInstanceOf(FacebookError);
    expect(err.message).toBe("Facebook didn't reply in time.");
    expect(err.retryable).toBe(true);
    expect(pub.saved.state).toMatchObject({ contentId: "direct-content", type: "photo" });
    expect(fake.postsTo("/photos")).toHaveLength(1);
  });

  it("stops before posting when the whole publish runs out of time, although each call was quick enough", async () => {
    const assets: MediaAsset[] = [];
    for (let i = 0; i < 12; i++) assets.push(await upload("jpeg"));
    const pub = publisher(assets);
    // Each upload takes 150 ms, well under its 300 ms limit, but three rounds of four need 450 ms.
    fake.slowNext("photos", ...Array<number>(12).fill(150));
    const err = await failure(pub.run(quick({ publishMs: 400, readMs: 200, postMs: 300, photoMs: 300 })));
    expect(err).toBeInstanceOf(FacebookError);
    expect(err.retryable).toBe(true);
    expect(fake.postsTo("/feed")).toEqual([]);
    expect(fake.posts).toEqual([]);
    expect(pub.saved.state).toMatchObject({ type: "album" });
  });

  it("waits a few minutes after a video upload times out, and the retry finds the video Facebook posted anyway", async () => {
    const pub = publisher([await upload("mp4")], "video");
    // Facebook takes the video after 300 ms; RF Media stops waiting after 100 ms.
    fake.slowNext("videos", 300);
    const err = await failure(pub.run(quick({ videoMs: 100 })));
    expect(err.message).toMatch(/didn't confirm the video upload/);
    expect(err).toMatchObject({ kind: "server", retryAfterMs: 5 * 60_000, noReply: true });
    expect(err.retryable).toBe(true);
    expect(pub.saved.state).toMatchObject({ type: "video" });

    await vi.waitFor(() => expect(fake.posts).toHaveLength(1));
    const result = await pub.run(quick());
    expect(result).toMatchObject({ postId: fake.posts[0]!.id, recovered: true });
    expect(fake.postsTo("/videos")).toHaveLength(1);
  });
});
