import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import sharp from "sharp";
import { db } from "@/lib/db";
import { encryptSecret } from "@/lib/crypto";
import { parseJson, toJson } from "@/lib/json";
import { putObject, putObjectAt, temporaryPublicUrl, verifyMediaLink } from "@/lib/media";
import { runDueJobs } from "@/lib/jobs/runner";
import { scheduleAt } from "@/lib/content-schedule";
import { validateForPlatform } from "@/lib/ai/review";
import {
  countHashtags, countMentions, igPostType, instagramMediaIssues, parseContainerStatus, parsePublishState, publishProblem, statusSubcode,
} from "@/lib/integrations/instagram-parse";
import { GET as mediaLink } from "@/app/api/media-link/route";
import { FakeInstagram, graphError } from "./helpers/fake-instagram";

/**
 * Instagram publishing end to end: the real scheduler, adapter, storage links, photo conversion and
 * database, with only Instagram replaced (tests/helpers/fake-instagram.ts). Publishing is switched on
 * for Instagram in the test environment (vitest.config.ts).
 */
const ALL_SCOPES = ["instagram_basic", "instagram_manage_insights", "instagram_content_publish"];
const photo = (width: number, height: number, mimeType = "image/jpeg") => ({ mimeType, width, height });
const video = (seconds: number) => ({ mimeType: "video/mp4", durationSeconds: seconds, sizeBytes: 5_000_000 });

describe("Instagram publishing rules", () => {
  it("makes one photo a photo post, one video a reel, and several files a carousel", () => {
    expect(igPostType("post", [photo(1080, 1080)])).toEqual({ type: "image" });
    expect(igPostType("post", [video(10)])).toEqual({ type: "reel" });
    expect(igPostType("reel", [video(10)])).toEqual({ type: "reel" });
    expect(igPostType("carousel", [photo(1080, 1080), video(10)])).toEqual({ type: "carousel" });
    expect(igPostType("post", [photo(1, 1), photo(1, 1)])).toEqual({ type: "carousel" });
    expect(igPostType("reel", [photo(1080, 1920)])).toMatchObject({ error: expect.stringMatching(/Reels need a video/) });
    expect(igPostType("reel", [video(5), video(5)])).toMatchObject({ error: expect.stringMatching(/single video/) });
    expect(igPostType("carousel", Array.from({ length: 21 }, () => photo(1, 1)))).toMatchObject({ error: expect.stringMatching(/up to 20/) });
    expect(igPostType("post", [])).toMatchObject({ error: expect.stringMatching(/need a photo or video/) });
  });

  it("checks photo shapes and video lengths: errors when publishing directly, warnings for reminders", () => {
    expect(instagramMediaIssues("post", [photo(1080, 1350), photo(1080, 1080), photo(1910, 1000)], true)).toEqual([]);
    const tall = instagramMediaIssues("post", [{ ...photo(1080, 1920), fileName: "phone.jpg" }], true);
    expect(tall).toEqual([{ level: "error", message: expect.stringMatching(/“phone\.jpg” is too tall .*1:1\.78.*4:5/) }]);
    expect(instagramMediaIssues("post", [photo(1080, 1920)], false)[0]!.level).toBe("warning");
    expect(instagramMediaIssues("carousel", [photo(1080, 1080), photo(3000, 1000)], true)[0]!.message).toMatch(/Item 2 is too wide/);
    expect(instagramMediaIssues("reel", [video(2)], true)[0]!.message).toMatch(/shorter than 3 seconds/);
    expect(instagramMediaIssues("reel", [video(16 * 60)], true)[0]!.message).toMatch(/longer than 15 minutes/);
    expect(instagramMediaIssues("post", [photo(500, 500, "image/gif")], true)).toEqual([{ level: "warning", message: expect.stringMatching(/GIF/) }]);
    // Stories are posted from a reminder in the Instagram app, which fits them to 9:16.
    expect(instagramMediaIssues("story", [photo(1080, 1920)], true)).toEqual([]);
    // Unknown sizes aren't guessed at.
    expect(instagramMediaIssues("post", [{ mimeType: "image/jpeg" }], true)).toEqual([]);
  });

  it("counts hashtags and @mentions the way Instagram does", () => {
    expect(countHashtags("Fresh #bread and #rotis today! #1 x#y https://a.test/#frag")).toBe(3);
    expect(countMentions("Thanks @asha_k and (@ravi.m)! Mail hello@bakery.test")).toBe(2);
  });

  it("adds Instagram's rules to the editor and scheduling checks", () => {
    const base = { platform: "instagram", format: "post", caption: "Hi", hashtags: [] as string[], mediaCount: 1 };
    const inCaption = Array.from({ length: 31 }, (_, i) => `#tag${i}`).join(" ");
    expect(validateForPlatform({ ...base, caption: inCaption }).map((v) => v.message)).toContainEqual(expect.stringMatching(/up to 30 hashtags, including any in the caption \(this post has 31\)/));
    const mentions = Array.from({ length: 21 }, (_, i) => `@user${i}`).join(" ");
    expect(validateForPlatform({ ...base, caption: mentions }).map((v) => v.message)).toContainEqual(expect.stringMatching(/up to 20 @mentions/));
    const tall = { ...base, media: [photo(1080, 1920)] };
    expect(validateForPlatform({ ...tall, direct: true }).filter((v) => v.level === "error").map((v) => v.message)).toContainEqual(expect.stringMatching(/too tall/));
    expect(validateForPlatform({ ...tall, direct: false }).filter((v) => v.level === "error")).toEqual([]);
  });

  it("explains publishing errors and what to do next", () => {
    expect(publishProblem(2207042)).toMatchObject({ retry: "later", waitMs: 3600_000 });
    expect(publishProblem(2207027)!.retry).toBe("ready");
    expect(publishProblem(2207052)!.retry).toBe("fresh");
    expect(publishProblem(2207009)).toMatchObject({ retry: "no", message: expect.stringMatching(/4:5/) });
    expect(publishProblem(2207026)!.message).toMatch(/MP4 or MOV/);
    expect(publishProblem(1234567)).toBeNull();
    expect(publishProblem(null)).toBeNull();
    expect(statusSubcode("Error: Media upload has failed with error code 2207026")).toBe(2207026);
    expect(statusSubcode("Finished")).toBeNull();
    expect(parseContainerStatus({ status_code: "IN_PROGRESS", status: "In Progress" })).toEqual({ code: "IN_PROGRESS", subcode: null });
    expect(parseContainerStatus({ status_code: "WEIRD" }).code).toBeNull();
  });

  it("only trusts saved progress that belongs to the same post", () => {
    const saved = { contentId: "c1", fingerprint: "f", startedAt: "2026-11-07T10:00:00.000Z", containerId: "179", children: ["1", "2"] };
    expect(parsePublishState(saved, "c1")).toMatchObject({ containerId: "179", children: ["1", "2"] });
    expect(parsePublishState(saved, "c2")).toBeNull();
    expect(parsePublishState({ ...saved, children: [1] }, "c1")!.children).toBeUndefined();
    expect(parsePublishState("nope", "c1")).toBeNull();
    // An upload Instagram said to replace stays marked as such.
    expect(parsePublishState({ ...saved, discard: true }, "c1")!.discard).toBe(true);
    expect(parsePublishState({ ...saved, discard: "yes" }, "c1")!.discard).toBeUndefined();
  });
});

// ------------------------------------------------------------------ database-backed

let workspaceId: string;
let user: { id: string; emailVerifiedAt: Date | null };
let fake: FakeInstagram;

beforeAll(async () => {
  const u = await db.user.create({ data: { email: `igpub${Date.now()}@example.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
  user = { id: u.id, emailVerifiedAt: u.emailVerifiedAt };
  const ws = await db.workspace.create({ data: { name: "IG Publish Bakery", ownerUserId: u.id } });
  workspaceId = ws.id;
  await db.workspaceMember.create({ data: { workspaceId, userId: u.id, role: "owner" } });
  await db.subscription.create({ data: { workspaceId, planId: "growth", status: "trialing", currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 14 * 86400_000) } });
});

beforeEach(() => {
  fake = new FakeInstagram().install();
});
afterEach(() => {
  vi.unstubAllGlobals();
});

const actor = () => ({ user, workspace: { id: workspaceId, requireApproval: false } });

let n = 0;
async function igAccount(scopes = ALL_SCOPES) {
  n++;
  const account = await db.socialAccount.create({
    data: {
      workspaceId,
      platform: "instagram",
      platformAccountId: `1784${Date.now()}${n}`,
      username: "crumbandco",
      displayName: `Crumb & Co. ${n}`,
      accountType: "business",
      isDemo: false,
      connectionStatus: "connected",
      grantedScopes: toJson(scopes),
      encryptedAccessToken: encryptSecret("long-token"),
      tokenExpiresAt: new Date(Date.now() + 59 * 86400_000),
    },
  });
  // Instagram knows this account by the same ID.
  fake.profile.id = account.platformAccountId;
  return account;
}

async function upload(kind: "jpeg" | "png" | "mp4", size: { width?: number; height?: number; seconds?: number } = {}) {
  const id = randomUUID();
  const width = size.width ?? 1080;
  const height = size.height ?? (kind === "mp4" ? 1920 : 1350);
  let data: Buffer;
  if (kind === "mp4") data = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(256)]);
  else if (kind === "png") data = await sharp({ create: { width, height, channels: 4, background: { r: 200, g: 80, b: 40, alpha: 0.5 } } }).png().toBuffer();
  else data = await sharp({ create: { width, height, channels: 3, background: "#c85028" } }).jpeg().toBuffer();
  const mimeType = kind === "mp4" ? "video/mp4" : `image/${kind}`;
  const ext = kind === "jpeg" ? "jpg" : kind;
  const storagePath = await putObject(workspaceId, id, ext, data, mimeType);
  return db.mediaAsset.create({
    data: { id, workspaceId, storagePath, fileName: `upload-${n}.${ext}`, mimeType, sizeBytes: data.length, width, height, durationSeconds: kind === "mp4" ? (size.seconds ?? 12) : null, createdById: user.id },
  });
}

let posts = 0;
/** A post scheduled the normal way (all checks), an hour from now. */
async function scheduledPost(accountId: string, media: { id: string }[], extra: { format?: string; altText?: string; caption?: string } = {}) {
  posts++;
  const item = await db.contentItem.create({
    data: {
      workspaceId,
      createdById: user.id,
      socialAccountId: accountId,
      title: `IG post ${posts}`,
      caption: extra.caption ?? `Fresh sourdough, batch ${posts}`,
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

/** The clock reaches the post's time (or its next check): make its publish job due. */
async function makeDue(contentId: string) {
  await db.job.updateMany({ where: { type: "publish_content", idempotencyKey: { startsWith: `publish:${contentId}:` }, status: "queued" }, data: { runAt: new Date(Date.now() - 1000) } });
}

async function runFor(contentId: string) {
  await makeDue(contentId);
  await runDueJobs(10);
  return db.contentItem.findUniqueOrThrow({ where: { id: contentId }, include: { publishAttempts: { orderBy: { attemptNumber: "asc" } } } });
}

const jobFor = (contentId: string) => db.job.findFirstOrThrow({ where: { type: "publish_content", idempotencyKey: { startsWith: `publish:${contentId}:` } } });
const savedState = async (contentId: string) => parseJson<{ instagram?: Record<string, unknown> }>((await db.contentItem.findUniqueOrThrow({ where: { id: contentId } })).platformPayload, {}).instagram;

describe("temporary media links", () => {
  it("serve a local file only with a valid, unexpired signature", async () => {
    const asset = await upload("jpeg");
    const url = new URL(await temporaryPublicUrl(asset.storagePath));
    expect(url.origin + url.pathname).toBe("http://localhost:3000/api/media-link");
    const ok = await mediaLink(new Request(url));
    expect(ok.status).toBe(200);
    expect(ok.headers.get("content-type")).toBe("image/jpeg");
    expect((await ok.arrayBuffer()).byteLength).toBe(asset.sizeBytes);

    const tampered = new URL(url);
    tampered.searchParams.set("p", asset.storagePath.replace(/\.jpg$/, ".png"));
    expect((await mediaLink(new Request(tampered))).status).toBe(403);
    const q = url.searchParams;
    expect(verifyMediaLink(q.get("p"), q.get("e"), q.get("s"), Date.now() + 3 * 3600_000)).toBeNull(); // expired
    expect(verifyMediaLink("../secrets", q.get("e"), q.get("s"))).toBeNull();
  });
});

describe("publishing to Instagram", () => {
  it("publishes a photo with its caption and alt text, then records Instagram's ID and link", async () => {
    const account = await igAccount();
    const asset = await upload("jpeg");
    const item = await scheduledPost(account.id, [asset], { altText: "A loaf on a wooden board" });
    const after = await runFor(item.id);

    expect(fake.published).toHaveLength(1);
    const [create] = fake.postsTo("/media");
    expect(create).toMatchObject({ caption: `Fresh sourdough, batch ${posts}\n\n#sourdough`, alt_text: "A loaf on a wooden board" });
    expect(create!.media_type).toBeUndefined();
    expect(fake.postsTo("/media_publish")).toEqual([{ creation_id: fake.published[0]!.containerId }]);
    expect(after).toMatchObject({ status: "published", platformPostId: fake.published[0]!.mediaId, publishedUrl: expect.stringMatching(/^https:\/\/www\.instagram\.com\/p\//) });
    expect(after.publishAttempts.map((a) => a.status)).toEqual(["succeeded"]);
    // The link Instagram downloads from serves the original JPEG.
    const link = new URL(create!.image_url!);
    expect(link.searchParams.get("p")).toBe(asset.storagePath);
    const file = await mediaLink(new Request(link));
    expect(Buffer.from(await file.arrayBuffer()).subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
  });

  it("converts a PNG to a JPEG first, since Instagram only takes JPEG photos", async () => {
    const account = await igAccount();
    const asset = await upload("png", { width: 1080, height: 1080 });
    const after = await runFor((await scheduledPost(account.id, [asset])).id);
    expect(after.status).toBe("published");
    const link = new URL(fake.postsTo("/media")[0]!.image_url!);
    expect(link.searchParams.get("p")).toBe(asset.storagePath.replace(/\.png$/, ".ig.jpg"));
    const file = await mediaLink(new Request(link));
    expect(file.headers.get("content-type")).toBe("image/jpeg");
    const meta = await sharp(Buffer.from(await file.arrayBuffer())).metadata();
    expect(meta).toMatchObject({ format: "jpeg", width: 1080, height: 1080 });
  });

  it("uses the JPEG copy an earlier publish made instead of converting and storing it again", async () => {
    const account = await igAccount();
    const asset = await upload("png", { width: 1080, height: 1080 });
    expect((await runFor((await scheduledPost(account.id, [asset])).id)).status).toBe("published");
    // Replace the copy with a recognisable JPEG: converting again would overwrite it.
    const copy = asset.storagePath.replace(/\.png$/, ".ig.jpg");
    const marker = await sharp({ create: { width: 640, height: 640, channels: 3, background: { r: 10, g: 20, b: 30 } } }).jpeg().toBuffer();
    await putObjectAt(copy, marker, "image/jpeg");

    expect((await runFor((await scheduledPost(account.id, [asset])).id)).status).toBe("published");
    const link = new URL(fake.postsTo("/media").at(-1)!.image_url!);
    expect(link.searchParams.get("p")).toBe(copy);
    const file = await mediaLink(new Request(link));
    expect(Buffer.from(await file.arrayBuffer()).equals(marker)).toBe(true);
  });

  /** The upload Instagram made for a given file. */
  const uploadFor = (asset: { storagePath: string }) =>
    [...fake.containers.values()].find((c) => new URL(c.params.image_url ?? c.params.video_url ?? "http://x").searchParams.get("p") === asset.storagePath)!;

  it("publishes a carousel as one post, in the order chosen", async () => {
    const account = await igAccount();
    const assets = [await upload("jpeg"), await upload("jpeg"), await upload("jpeg")];
    const after = await runFor((await scheduledPost(account.id, assets, { format: "carousel", altText: "Three loaves" })).id);
    expect(after.status).toBe("published");
    const creates = fake.postsTo("/media");
    expect(creates).toHaveLength(4);
    const items = creates.filter((c) => c.is_carousel_item === "true");
    expect(items).toHaveLength(3);
    expect(items.every((c) => c.image_url && !c.caption)).toBe(true);
    // Alt text goes on the first photo only.
    expect(items.filter((c) => c.alt_text === "Three loaves").map((c) => new URL(c.image_url!).searchParams.get("p"))).toEqual([assets[0]!.storagePath]);
    expect(creates.find((c) => c.media_type === "CAROUSEL")).toMatchObject({ children: assets.map((a) => uploadFor(a).id).join(","), caption: expect.stringContaining("#sourdough") });
    expect(fake.published).toHaveLength(1);
  });

  it("waits for a carousel's video to be processed before making the carousel", async () => {
    const account = await igAccount();
    const assets = [await upload("jpeg", { width: 1080, height: 1080 }), await upload("mp4", { seconds: 8 })];
    const item = await scheduledPost(account.id, assets, { format: "carousel" });

    const first = await runFor(item.id);
    expect(first.status).toBe("publishing");
    expect(uploadFor(assets[1]!).params).toMatchObject({ media_type: "VIDEO", is_carousel_item: "true" });
    expect(fake.postsTo("/media").some((c) => c.media_type === "CAROUSEL")).toBe(false);

    const done = await runFor(item.id);
    expect(done.status).toBe("published");
    expect(fake.postsTo("/media")).toHaveLength(3); // two items, made once, and the carousel
    expect(fake.published[0]!.params).toMatchObject({ media_type: "CAROUSEL", children: assets.map((a) => uploadFor(a).id).join(",") });
  });

  it("makes a photo carousel's items again when they expired before a retry", async () => {
    const account = await igAccount();
    const assets = [await upload("jpeg"), await upload("jpeg"), await upload("jpeg")];
    const item = await scheduledPost(account.id, assets, { format: "carousel" });
    // The items are made, then Instagram refuses the carousel itself until the account is sorted out.
    fake.failNext("carousel", graphError(400, 25, 2207050, "The account is restricted"));
    const failed = await runFor(item.id);
    expect(failed).toMatchObject({ status: "failed", lastError: expect.stringMatching(/restricted this account/) });
    const expired = (await savedState(item.id))!.children as string[];
    expect(expired).toHaveLength(3);

    // The owner retries the next day, when Instagram has dropped the unused items.
    for (const id of expired) fake.containers.get(id)!.status = "EXPIRED";
    await scheduleAt(actor(), item.id, new Date(Date.now() + 3600_000));
    const retried = await runFor(item.id);
    expect(retried).toMatchObject({ status: "publishing", lastError: expect.stringMatching(/expired\. RF Media will start again/) });

    const done = await runFor(item.id);
    expect(done.status).toBe("published");
    expect(fake.published).toHaveLength(1);
    // New items, in the order chosen.
    const children = fake.published[0]!.params.children!.split(",");
    expect(children.some((id) => expired.includes(id))).toBe(false);
    expect(children.map((id) => new URL(fake.containers.get(id)!.params.image_url!).searchParams.get("p"))).toEqual(assets.map((a) => a.storagePath));
  });

  it("waits for a reel to finish processing without using up retries", async () => {
    const account = await igAccount();
    const item = await scheduledPost(account.id, [await upload("mp4", { seconds: 20 })], { format: "reel" });
    fake.videoChecks = 1;

    const first = await runFor(item.id);
    expect(first.status).toBe("publishing");
    expect(first.publishAttempts).toHaveLength(0);
    expect(fake.published).toHaveLength(0);
    const job = await jobFor(item.id);
    expect(job).toMatchObject({ status: "queued", attempts: 0 });
    expect(job.runAt.getTime()).toBeGreaterThan(Date.now() + 30_000);
    expect(fake.postsTo("/media")[0]).toMatchObject({ media_type: "REELS", share_to_feed: "true", video_url: expect.stringContaining("/api/media-link") });

    const done = await runFor(item.id);
    expect(done.status).toBe("published");
    expect(fake.postsTo("/media")).toHaveLength(1); // the same upload, not a new one
    expect(fake.published).toHaveLength(1);
  });

  it("never posts twice when Instagram's reply is lost", async () => {
    const account = await igAccount();
    const item = await scheduledPost(account.id, [await upload("jpeg")]);
    fake.dropNextPublishReply = true;

    const first = await runFor(item.id);
    expect(first.status).toBe("publishing");
    expect(first.lastError).toMatch(/Couldn't reach Instagram.*Retrying automatically/);
    expect(fake.published).toHaveLength(1); // it did go live

    const second = await runFor(item.id);
    expect(fake.published).toHaveLength(1);
    expect(fake.postsTo("/media_publish")).toHaveLength(1);
    expect(second).toMatchObject({ status: "published", platformPostId: fake.published[0]!.mediaId });
  });

  it("never posts twice when Instagram reports an error for a post that went live", async () => {
    const account = await igAccount();
    const item = await scheduledPost(account.id, [await upload("jpeg")]);
    fake.errorAfterNextPublish = graphError(500, -1, 2207001, "An unexpected error has occurred. Please retry your request later.");

    const first = await runFor(item.id);
    expect(first.status).toBe("publishing");
    expect(first.lastError).toMatch(/server error\. RF Media will try again\. Retrying automatically/);
    expect(fake.published).toHaveLength(1); // it did go live
    // The upload is kept, marked to be replaced, so the next attempt checks it before making a new one.
    expect(await savedState(item.id)).toMatchObject({ containerId: fake.published[0]!.containerId, discard: true });

    const second = await runFor(item.id);
    expect(second).toMatchObject({ status: "published", platformPostId: fake.published[0]!.mediaId });
    expect(fake.published).toHaveLength(1);
    expect(fake.postsTo("/media")).toHaveLength(1);
    expect(fake.postsTo("/media_publish")).toHaveLength(1);
  });

  it("makes a new upload when Instagram couldn't use the old one and it didn't go live", async () => {
    const account = await igAccount();
    // Instagram couldn't make the post from the upload (still there), or has lost the upload.
    for (const [subcode, lost] of [[2207032, false], [2207008, true]] as const) {
      const item = await scheduledPost(account.id, [await upload("jpeg")]);
      fake.failNext("publish", graphError(400, -1, subcode));
      expect((await runFor(item.id)).lastError).toMatch(/RF Media will try again\. Retrying automatically/);
      const old = (await savedState(item.id))!.containerId as string;
      if (lost) fake.forget(old);

      const uploads = fake.postsTo("/media").length;
      expect((await runFor(item.id)).status).toBe("published");
      expect(fake.postsTo("/media")).toHaveLength(uploads + 1);
      expect(fake.published.at(-1)!.containerId).not.toBe(old);
    }
    expect(fake.published).toHaveLength(2);
  });

  it("forgets the upload when Instagram refuses the post until something is fixed", async () => {
    const account = await igAccount();
    const item = await scheduledPost(account.id, [await upload("jpeg")]);
    fake.failNext("publish", graphError(400, 25, 2207050, "The account is restricted"));
    const after = await runFor(item.id);
    expect(after).toMatchObject({ status: "failed", lastError: expect.stringMatching(/restricted this account/) });
    expect(await savedState(item.id)).toBeUndefined();
  });

  it("waits an hour when the daily limit is reached, then publishes the same upload", async () => {
    const account = await igAccount();
    const item = await scheduledPost(account.id, [await upload("jpeg")]);
    fake.failNext("publish", graphError(400, 9, 2207042, "You reached maximum number of posts that is allowed to be published by Content Publishing API."));

    const first = await runFor(item.id);
    expect(first.lastError).toMatch(/daily limit .* about 60 minutes/);
    expect((await jobFor(item.id)).runAt.getTime()).toBeGreaterThan(Date.now() + 59 * 60_000);
    expect(await savedState(item.id)).toMatchObject({ containerId: expect.any(String) });

    const second = await runFor(item.id);
    expect(second.status).toBe("published");
    expect(fake.postsTo("/media")).toHaveLength(1);
    expect(second.publishAttempts.map((a) => a.status)).toEqual(["failed", "succeeded"]);
  });

  it("fails with a clear reason when Instagram can't process a video", async () => {
    const account = await igAccount();
    const item = await scheduledPost(account.id, [await upload("mp4")], { format: "reel" });
    fake.failNextVideoWith = 2207026;

    expect((await runFor(item.id)).status).toBe("publishing");
    const after = await runFor(item.id);
    expect(after.status).toBe("failed");
    expect(after.lastError).toMatch(/MP4 or MOV/);
    expect(fake.published).toHaveLength(0);
    // Forgotten once reported: retrying after a fix starts a new upload.
    expect(await savedState(item.id)).toBeUndefined();
  });

  it("refuses to schedule a photo Instagram would reject, before it's due", async () => {
    const account = await igAccount();
    const tall = await upload("jpeg", { width: 1080, height: 1920 });
    await expect(scheduledPost(account.id, [tall])).rejects.toThrow(/too tall for an Instagram feed post/);
    const still = await upload("jpeg", { width: 1080, height: 1080 });
    await expect(scheduledPost(account.id, [still], { format: "reel" })).rejects.toThrow(/Reels need a video/);
  });

  it("sends a reminder instead when the account didn't allow posting", async () => {
    const account = await igAccount(["instagram_basic", "instagram_manage_insights"]);
    // The shape check is only a warning here: the Instagram app crops when posting by hand.
    const item = await scheduledPost(account.id, [await upload("jpeg", { width: 1080, height: 1920 })]);
    const after = await runFor(item.id);
    expect(after).toMatchObject({ status: "scheduled", publishMode: "reminder" });
    expect(after.publishAttempts.map((a) => a.status)).toEqual(["reminder_sent"]);
    expect(fake.calls.filter((c) => c.method === "POST")).toHaveLength(0);
  });

  it("asks for a reconnect when Instagram rejects the token", async () => {
    const account = await igAccount();
    const item = await scheduledPost(account.id, [await upload("jpeg")]);
    fake.failNext("create", graphError(400, 190, undefined, "Error validating access token"));
    const after = await runFor(item.id);
    expect(after.status).toBe("failed");
    expect(after.lastError).toMatch(/Reconnect/);
    expect((await db.socialAccount.findUniqueOrThrow({ where: { id: account.id } })).connectionStatus).toBe("expired");
  });
});
