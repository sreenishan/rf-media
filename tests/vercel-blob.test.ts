import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import sharp from "sharp";

/**
 * File storage on a private Vercel Blob store (STORAGE_DRIVER=vercel-blob): uploads straight from the
 * browser, the links Instagram and Facebook download from, and how the app shows files. The Blob SDK's
 * network calls are answered by a fake store (tests/helpers/fake-blob), which checks signed links the
 * way Vercel does; links are signed by the real SDK. Storage is switched for this file only.
 */
const { fake } = await vi.hoisted(async () => {
  const { FakeBlob } = await import("./helpers/fake-blob");
  return { fake: new FakeBlob("teststore123") };
});
vi.mock("@vercel/blob", async (importOriginal) => fake.sdk(await importOriginal<typeof import("@vercel/blob")>()));

const viewer = vi.hoisted(() => ({ workspaceId: "", userId: "", verified: true }));
vi.mock("@/lib/workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspace")>()),
  getWorkspaceContext: async () =>
    viewer.workspaceId
      ? { workspace: { id: viewer.workspaceId }, user: { id: viewer.userId, emailVerifiedAt: viewer.verified ? new Date() : null }, role: "owner", can: () => true }
      : null,
}));

const BLOB_ENV: Record<string, string> = { STORAGE_DRIVER: "vercel-blob", BLOB_STORE_ID: "store_teststore123" };
const before = Object.fromEntries(Object.keys(BLOB_ENV).map((k) => [k, process.env[k]]));
Object.assign(process.env, BLOB_ENV);
vi.resetModules();
const { db } = await import("@/lib/db");
const media = await import("@/lib/media");
const quota = await import("@/lib/storage-quota");
const { startDirectUpload, finishDirectUpload } = await import("@/lib/direct-upload");
const { runDueJobs } = await import("@/lib/jobs/runner");
const { GET: viewMedia } = await import("@/app/api/media/[id]/route");
const { POST: uploadThroughApp } = await import("@/app/api/media/route");
const { POST: startThroughRoute } = await import("@/app/api/media/direct/start/route");
const { BlobNotFoundError } = await import("@vercel/blob");

/** Workspaces made by tests below, deleted at the end (other tests, like the weekly digest, go through every workspace). */
const extraWorkspaces: string[] = [];
afterAll(async () => {
  await db.job.deleteMany({ where: { type: "cleanup_media", workspaceId: { in: [actor.workspaceId, other.workspaceId, ...extraWorkspaces] } } });
  await db.workspace.deleteMany({ where: { id: { in: extraWorkspaces } } });
  for (const [k, v] of Object.entries(before)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});
afterEach(() => {
  vi.useRealTimers();
  fake.ignoreRange = false;
  fake.recover();
  Object.assign(viewer, { workspaceId: "", userId: "", verified: true });
});

type Who = { workspaceId: string; userId: string };
let made = 0;
async function make(name: string): Promise<Who> {
  const u = await db.user.create({ data: { email: `${name}${Date.now()}-${made++}@example.test`, name, passwordHash: "x", emailVerifiedAt: new Date() } });
  const ws = await db.workspace.create({ data: { name: `${name} workspace`, ownerUserId: u.id } });
  await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: u.id, role: "owner" } });
  return { workspaceId: ws.id, userId: u.id };
}
/** A workspace on a trial (so the upload routes let its people in), deleted at the end. */
async function trialWorkspace(ownerUserId: string): Promise<Who> {
  const ws = await db.workspace.create({ data: { name: "Trial workspace", ownerUserId } });
  await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: ownerUserId, role: "owner" } });
  await db.subscription.create({ data: { workspaceId: ws.id, planId: "growth", status: "trialing", currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 14 * 86400_000) } });
  extraWorkspaces.push(ws.id);
  return { workspaceId: ws.id, userId: ownerUserId };
}
/** Someone new, with a trial workspace of their own. */
async function newcomer(name: string): Promise<Who> {
  const u = await db.user.create({ data: { email: `${name}${Date.now()}-${made++}@example.test`, name, passwordHash: "x", emailVerifiedAt: new Date() } });
  return trialWorkspace(u.id);
}

let actor: Who;
let other: Who;
beforeAll(async () => {
  actor = await make("blobber");
  other = await make("stranger");
});

const png = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "#3366cc" } }).png().toBuffer();
const jpeg = (size = 600) => sharp({ create: { width: size, height: size, channels: 3, background: "#aa5500" } }).jpeg().toBuffer();
const mp4 = (bytes: number) => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(bytes - 12)]);
const later = (ms: number) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + ms);
};

type Link = { uploadUrl: string; headers: Record<string, string>; token: string };
async function linkFor(input: { fileName: string; mimeType: string; sizeBytes: number }, who = actor): Promise<Link> {
  const start = await startDirectUpload(who, input);
  if (!("uploadUrl" in start)) throw new Error(`expected an upload link, got ${JSON.stringify(start)}`);
  return start;
}
/** What the browser does with the link. */
const send = (link: Link, body: Buffer, url = link.uploadUrl) => fake.fetch(url, { method: "PUT", headers: link.headers, body });
const withParam = (url: string, key: string, value: string) => {
  const u = new URL(url);
  u.searchParams.set(key, value);
  return u.toString();
};

describe("uploads straight to Vercel Blob", () => {
  it("issues a link for this one new file, which storage accepts, then adds the file to the library", async () => {
    const data = await png(1200, 900);
    const link = await linkFor({ fileName: "shopfront.png", mimeType: "image/png", sizeBytes: data.length });
    const url = new URL(link.uploadUrl);
    const path = url.searchParams.get("pathname")!;
    expect(url.origin + url.pathname).toBe("https://vercel.com/api/blob/");
    expect(path).toMatch(new RegExp(`^media/${actor.workspaceId}/[0-9a-f-]{36}\\.png$`));
    // The link only accepts a PNG of at most this size, at this path, and can't replace a file.
    expect(Object.fromEntries([...url.searchParams].filter(([k]) => k.startsWith("vercel-blob-") && !/delegation|signature|valid-until/.test(k)))).toEqual({
      "vercel-blob-allowed-content-types": "image/png",
      "vercel-blob-maximum-size-in-bytes": String(data.length),
      "vercel-blob-add-random-suffix": "false",
      "vercel-blob-allow-overwrite": "false",
    });
    // The key behind it was issued for this upload alone, with the same limits, for 15 minutes.
    const key = fake.callsTo("issueSignedToken").at(-1)!.options;
    expect(key).toMatchObject({ pathname: path, operations: ["put"], allowedContentTypes: ["image/png"], maximumSizeInBytes: data.length });
    expect(key.validUntil).toBeGreaterThan(Date.now() + 14 * 60_000);
    expect(key.validUntil).toBeLessThanOrEqual(Date.now() + 15 * 60_000);
    // The headers @vercel/blob's own browser upload sends.
    expect(link.headers).toEqual({ "x-api-version": "13", "x-vercel-blob-access": "private", "x-vercel-blob-store-id": "teststore123", "x-content-type": "image/png" });

    expect((await send(link, data)).status).toBe(200);
    const asset = await finishDirectUpload(actor, { token: link.token, fileName: "shopfront.png", folder: "Shop", tags: ["front"] });
    expect(asset).toMatchObject({ workspaceId: actor.workspaceId, mimeType: "image/png", sizeBytes: data.length, width: 1200, height: 900, folder: "Shop" });
    expect(`media/${asset.storagePath}`).toBe(path);
    expect(fake.objects.get(path)!.contentType).toBe("image/png");
    // The file's start was read straight from storage, not the CDN cache, to check it.
    expect(fake.callsTo("get").at(-1)!.options).toMatchObject({ access: "private", useCache: false, headers: { Range: "bytes=0-262143" } });
    // Finishing again (a retried request) returns the same file.
    expect((await finishDirectUpload(actor, { token: link.token, fileName: "shopfront.png" })).id).toBe(asset.id);
  });

  it("records a video with the size and length the browser read", async () => {
    const data = mp4(50_000);
    const link = await linkFor({ fileName: "reel.mp4", mimeType: "video/mp4", sizeBytes: data.length });
    expect(link.headers["x-content-type"]).toBe("video/mp4");
    expect((await send(link, data)).status).toBe(200);
    const asset = await finishDirectUpload(actor, { token: link.token, fileName: "reel.mp4", width: 1080, height: 1920, duration: 12.5 });
    expect(asset).toMatchObject({ mimeType: "video/mp4", width: 1080, height: 1920, durationSeconds: 12.5, sizeBytes: 50_000 });
  });

  it("can't be used for a bigger file, another path or type, to replace the file, or after it expires", async () => {
    const link = await linkFor({ fileName: "clip.mp4", mimeType: "video/mp4", sizeBytes: 6000 });
    expect((await send(link, mp4(9000))).status).toBe(400);
    expect(fake.requests.at(-1)!.reason).toMatch(/cannot be greater than 6000/);
    // Editing the link breaks its signature.
    for (const [k, v] of [["pathname", `media/${actor.workspaceId}/other.mp4`], ["vercel-blob-maximum-size-in-bytes", "999999999"], ["vercel-blob-allow-overwrite", "true"], ["vercel-blob-allowed-content-types", "image/png,video/mp4"]]) {
      expect((await send(link, mp4(6000), withParam(link.uploadUrl, k!, v!))).status).toBe(403);
    }
    expect((await send(link, mp4(6000))).status).toBe(200);
    // Used once: it can't replace the file it uploaded (after the app checked it).
    expect((await send(link, mp4(6000))).status).toBe(400);
    expect(fake.requests.at(-1)!.reason).toBe("This blob already exists");

    const late = await linkFor({ fileName: "late.mp4", mimeType: "video/mp4", sizeBytes: 6000 });
    later(16 * 60_000);
    expect((await send(late, mp4(6000))).status).toBe(403);
    expect(fake.requests.at(-1)!.reason).toBe("expired");
  });

  it("checks the file's own first bytes, and deletes one that isn't an image or video", async () => {
    const text = Buffer.from("not really a video ".repeat(200));
    const link = await linkFor({ fileName: "trick.mp4", mimeType: "video/mp4", sizeBytes: text.length });
    expect((await send(link, text)).status).toBe(200);
    const path = new URL(link.uploadUrl).searchParams.get("pathname")!;
    await expect(finishDirectUpload(actor, { token: link.token, fileName: "trick.mp4" })).rejects.toMatchObject({ status: 415 });
    expect(fake.objects.has(path)).toBe(false);
    expect(fake.callsTo("del").at(-1)!.pathname).toBe(path);
  });

  it("finishes only uploads that reached storage", async () => {
    const unused = await linkFor({ fileName: "b.png", mimeType: "image/png", sizeBytes: 1234 });
    await expect(finishDirectUpload(actor, { token: unused.token, fileName: "b.png" })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/didn't reach storage/) });
    expect(fake.callsTo("head").at(-1)!.pathname).toBe(new URL(unused.uploadUrl).searchParams.get("pathname"));
  });
});

describe("room in the store, and uploads nobody finished", () => {
  const MB = 1024 * 1024;
  const pathOf = (link: Link) => new URL(link.uploadUrl).searchParams.get("pathname")!;
  /** The room an upload holds in the store, which is also its cleanup job. */
  const holdOf = (link: Link) => db.job.findUniqueOrThrow({ where: { idempotencyKey: `upload-cleanup:${pathOf(link).slice("media/".length)}` } });
  const queuedHolds = () => db.job.count({ where: { type: "cleanup_media", workspaceId: actor.workspaceId, status: "queued" } });
  const runCleanups = () => runDueJobs(50, { types: ["cleanup_media"] });
  /** A library file that takes up space, without storing anything. */
  const madeUp = (who: typeof actor, name: string, sizeBytes: number) =>
    db.mediaAsset.create({ data: { workspaceId: who.workspaceId, storagePath: `${who.workspaceId}/${name}`, fileName: name, mimeType: "video/mp4", sizeBytes, createdById: who.userId } });

  it("holds each upload's room until it's finished, and deletes uploads nobody finished once they can't be", async () => {
    const data = await png(300, 200);
    const done = await linkFor({ fileName: "kept.png", mimeType: "image/png", sizeBytes: data.length });
    const hold = await holdOf(done);
    expect(hold).toMatchObject({ type: "cleanup_media", status: "queued", workspaceId: actor.workspaceId, maxAttempts: 8 });
    expect(JSON.parse(hold.payload)).toEqual({ paths: [pathOf(done).slice("media/".length)], ifUnreferenced: true, sizeBytes: data.length, userId: actor.userId });
    // It runs 10 minutes after the upload's 1-hour ticket expires, when the upload can't be finished any more.
    expect(hold.runAt.getTime() - Date.now()).toBeGreaterThan(69 * 60_000);
    expect(hold.runAt.getTime() - Date.now()).toBeLessThanOrEqual(70 * 60_000);
    expect((await send(done, data)).status).toBe(200);
    await finishDirectUpload(actor, { token: done.token, fileName: "kept.png" });
    expect((await holdOf(done)).status).toBe("succeeded");

    // One sent but never finished (say its reply was lost and the page was closed), and one never sent.
    const abandoned = await linkFor({ fileName: "left.mp4", mimeType: "video/mp4", sizeBytes: 9000 });
    expect((await send(abandoned, mp4(9000))).status).toBe(200);
    const unsent = await linkFor({ fileName: "unsent.png", mimeType: "image/png", sizeBytes: 500 });
    expect((await quota.storageUsed(actor.workspaceId)).pending).toBeGreaterThanOrEqual(9500);

    later(71 * 60_000);
    await runCleanups();
    expect(fake.objects.has(pathOf(abandoned))).toBe(false);
    expect(fake.objects.has(pathOf(done))).toBe(true);
    for (const link of [abandoned, unsent]) expect((await holdOf(link)).status).toBe("succeeded");
    // The room they held is free again.
    expect((await quota.storageUsed(actor.workspaceId)).pending).toBe(0);
  });

  it("deletes a file it turned away later, when storage won't delete it at the time", async () => {
    const text = Buffer.from("not really a video ".repeat(200));
    const link = await linkFor({ fileName: "trick.mp4", mimeType: "video/mp4", sizeBytes: text.length });
    expect((await send(link, text)).status).toBe(200);
    fake.failNext("del", new Error("Vercel Blob: The blob service is currently not available. Please try again."));
    // The person hears what's wrong with the file, not about storage.
    await expect(finishDirectUpload(actor, { token: link.token, fileName: "trick.mp4" })).rejects.toMatchObject({ status: 415, message: expect.stringMatching(/isn't a supported image or video/) });
    expect(fake.objects.has(pathOf(link))).toBe(true);
    expect((await holdOf(link)).status).toBe("queued");

    later(71 * 60_000);
    await runCleanups();
    expect(fake.objects.has(pathOf(link))).toBe(false);
    expect((await holdOf(link)).status).toBe("succeeded");
  });

  it("refuses an upload there's no room for: in the whole store (900 MB on Vercel Blob), or in the workspace (500 MB)", async () => {
    expect(quota.storageLimits()).toEqual({ workspaceBytes: 500 * MB, ownerBytes: 500 * MB, totalBytes: 900 * MB, userPendingBytes: 350 * MB });
    const holds = await queuedHolds();
    // Other workspaces have filled the store up to its last 10 MB.
    const store = await quota.storageUsed();
    const theirs = await madeUp(other, "huge.mp4", 900 * MB - store.stored - store.pending - 10 * MB);
    try {
      await expect(startDirectUpload(actor, { fileName: "reel.mp4", mimeType: "video/mp4", sizeBytes: 30 * MB })).rejects.toMatchObject({ status: 413, message: quota.STORE_FULL });
      expect(await queuedHolds()).toBe(holds);
      // A file that still fits is let in.
      expect("uploadUrl" in (await startDirectUpload(actor, { fileName: "clip.mp4", mimeType: "video/mp4", sizeBytes: 5 * MB }))).toBe(true);
      expect(await queuedHolds()).toBe(holds + 1);
    } finally {
      await db.mediaAsset.delete({ where: { id: theirs.id } });
    }

    // This workspace has 20 MB left, counting the clip still on its way.
    const used = await quota.storageUsed(actor.workspaceId);
    const mine = await madeUp(actor, "long.mp4", 500 * MB - used.stored - used.pending - 20 * MB);
    try {
      await expect(startDirectUpload(actor, { fileName: "reel.mp4", mimeType: "video/mp4", sizeBytes: 30 * MB })).rejects.toMatchObject({
        status: 413,
        message:
          "This file doesn't fit in the 20 MB left of this workspace's 500 MB of file storage. Delete files you no longer need in Photos & videos, then try again. Uploads that didn't finish free their space within about an hour.",
      });
    } finally {
      await db.mediaAsset.delete({ where: { id: mine.id } });
    }
  });

  it("lets go of the room when no upload link could be issued", async () => {
    const holds = await queuedHolds();
    fake.failNext("issueSignedToken", new Error("Vercel Blob: This store has been suspended."));
    await expect(startDirectUpload(actor, { fileName: "x.mp4", mimeType: "video/mp4", sizeBytes: 5000 })).rejects.toThrow(/suspended/);
    expect(await queuedHolds()).toBe(holds);
  });

  it("keeps one person to 350 MB on its way, so sizes they announce and never send can't fill the store for everyone", async () => {
    // The store holds 300 MB. Someone starts 300 MB and then 200 MB in one workspace, and 100 MB in
    // another of theirs, and never sends a byte: together that would fill the store's 900 MB.
    const sender = await newcomer("announcer");
    const theirOther = await trialWorkspace(sender.userId);
    const store = await quota.storageUsed();
    const stored = await madeUp(other, "stored.mp4", Math.max(0, 300 * MB - store.stored - store.pending));
    const links: Link[] = [];
    try {
      links.push(await linkFor({ fileName: "first.mp4", mimeType: "video/mp4", sizeBytes: 300 * MB }, sender));
      for (const [who, sizeBytes] of [[sender, 200 * MB], [theirOther, 100 * MB]] as const) {
        await expect(startDirectUpload(who, { fileName: "more.mp4", mimeType: "video/mp4", sizeBytes })).rejects.toMatchObject({ status: 413, message: quota.UPLOADS_UNFINISHED });
      }
      // Everyone else can still upload.
      links.push(await linkFor({ fileName: "theirs.mp4", mimeType: "video/mp4", sizeBytes: 200 * MB }));
    } finally {
      for (const link of links) await quota.cancelUpload(pathOf(link).slice("media/".length));
      await db.mediaAsset.delete({ where: { id: stored.id } });
    }
  });

  it("counts all the workspaces one person owns against 500 MB, so more workspaces don't mean more room", async () => {
    const owner = await newcomer("collector");
    const second = await trialWorkspace(owner.userId);
    const kept = await madeUp(owner, "kept.mp4", 400 * MB);
    const links: Link[] = [];
    try {
      await expect(startDirectUpload(second, { fileName: "more.mp4", mimeType: "video/mp4", sizeBytes: 150 * MB })).rejects.toMatchObject({
        status: 413,
        message: "This file doesn't fit in the 100 MB left of the 500 MB of file storage your workspaces share. Delete files you no longer need in Photos & videos, in any of your workspaces, then try again.",
      });
      links.push(await linkFor({ fileName: "fits.mp4", mimeType: "video/mp4", sizeBytes: 100 * MB }, second));
    } finally {
      for (const link of links) await quota.cancelUpload(pathOf(link).slice("media/".length));
      await db.mediaAsset.delete({ where: { id: kept.id } });
    }
  });
});

describe("uploads in 30 days (a Hobby store takes 2,000 a month)", () => {
  const MB = 1024 * 1024;
  const DAY = 24 * 3600_000;
  const today = () => Math.floor(Date.now() / DAY);
  const storeKey = () => `media-upload-store:${today()}`;
  const countOf = async (key: string) => (await db.rateLimit.findUnique({ where: { key } }))?.count ?? 0;
  const queuedHolds = () => db.job.count({ where: { type: "cleanup_media", status: "queued" } });
  /** Sets today's count so the store's last 30 days add up to `total`; returns how to put it back. */
  async function storeCountAt(total: number) {
    const key = storeKey();
    const earlier = await db.rateLimit.findMany({ where: { key: { in: Array.from({ length: 30 }, (_, i) => `media-upload-store:${today() - 1 - i}`) } } });
    const count = total - earlier.reduce((n, r) => n + r.count, 0);
    const was = await db.rateLimit.findUnique({ where: { key } });
    await db.rateLimit.upsert({ where: { key }, create: { key, count, resetAt: new Date((today() + 31) * DAY) }, update: { count } });
    return async () => {
      if (was) await db.rateLimit.update({ where: { key }, data: { count: was.count } });
      else await db.rateLimit.delete({ where: { key } });
    };
  }
  const signIn = (who: Who) => Object.assign(viewer, { workspaceId: who.workspaceId, userId: who.userId });
  const sendThroughApp = async (name: string) => {
    const form = new FormData();
    form.set("file", new File([new Uint8Array(await png(30 + name.length, 20))], name, { type: "image/png" }));
    return uploadThroughApp(new Request("http://localhost:3000/api/media", { method: "POST", body: form }));
  };
  const startByRoute = () =>
    startThroughRoute(
      new Request("http://localhost:3000/api/media/direct/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fileName: "reel.mp4", mimeType: "video/mp4", sizeBytes: 6000 }) }),
    );
  const STORE_USED_UP = /^File storage has had all the uploads it allows in 30 days, for all workspaces together\. You can upload again in about \d+ days\. Files already uploaded keep working\.$/;

  it("are 1,500 for the whole store and 300 per person by default", () => {
    expect(quota.uploadAllowances()).toEqual({ perHour: 200, userPerMonth: 300, storePerMonth: 1500 });
  });

  it("refuse a person's uploads past their 300, and everyone's past the store's 1,500, both ways of uploading", async () => {
    const busy = await newcomer("busy");
    signIn(busy);
    await db.rateLimit.create({ data: { key: `media-upload-month:${busy.userId}`, count: 300, resetAt: new Date(Date.now() + 10 * DAY) } });
    const theirs = "You've uploaded as many files as one person can in 30 days. You can upload again in about 10 days.";
    await expect(startDirectUpload(busy, { fileName: "x.mp4", mimeType: "video/mp4", sizeBytes: 6000 })).rejects.toMatchObject({ status: 429, message: theirs });
    const res = await sendThroughApp("busy.png");
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: theirs });

    const fresh = await newcomer("fresh");
    const putBack = await storeCountAt(1500);
    try {
      const holds = await queuedHolds();
      const puts = fake.callsTo("put").length;
      const storeToday = await countOf(storeKey());
      await expect(startDirectUpload(fresh, { fileName: "y.mp4", mimeType: "video/mp4", sizeBytes: 6000 })).rejects.toMatchObject({ status: 429, message: expect.stringMatching(STORE_USED_UP) });
      signIn(fresh);
      const viaApp = await sendThroughApp("fresh.png");
      expect(viaApp.status).toBe(429);
      expect(((await viaApp.json()) as { error: string }).error).toMatch(STORE_USED_UP);
      // Nothing was held or stored, and the refused uploads don't count against the person.
      expect(await queuedHolds()).toBe(holds);
      expect(fake.callsTo("put").length).toBe(puts);
      expect(await countOf(`media-upload-month:${fresh.userId}`)).toBe(0);
      expect(await countOf(storeKey())).toBe(storeToday);
    } finally {
      await putBack();
    }
    expect("uploadUrl" in (await startDirectUpload(fresh, { fileName: "y.mp4", mimeType: "video/mp4", sizeBytes: 6000 }))).toBe(true);
  });

  it("don't count an upload turned away for lack of room, or one that got no link", async () => {
    const who = await newcomer("unlucky");
    const counts = async () => [await countOf(`media-upload-month:${who.userId}`), await countOf(storeKey())];
    const before = await counts();
    const full = await db.mediaAsset.create({ data: { workspaceId: who.workspaceId, storagePath: `${who.workspaceId}/full.mp4`, fileName: "full.mp4", mimeType: "video/mp4", sizeBytes: 500 * MB, createdById: who.userId } });
    try {
      await expect(startDirectUpload(who, { fileName: "z.mp4", mimeType: "video/mp4", sizeBytes: 6000 })).rejects.toMatchObject({ status: 413 });
      signIn(who);
      expect((await sendThroughApp("unlucky.png")).status).toBe(413);
      expect(await counts()).toEqual(before);
    } finally {
      await db.mediaAsset.delete({ where: { id: full.id } });
    }
    fake.failNext("issueSignedToken", new Error("Vercel Blob: The blob service is currently not available. Please try again."));
    await expect(startDirectUpload(who, { fileName: "z.mp4", mimeType: "video/mp4", sizeBytes: 6000 })).rejects.toThrow(/not available/);
    expect(await counts()).toEqual(before);
    // An upload that got its link counts.
    await linkFor({ fileName: "z.mp4", mimeType: "video/mp4", sizeBytes: 6000 }, who);
    expect(await counts()).toEqual([before[0]! + 1, before[1]! + 1]);
  });

  it("start uploads straight to storage only for people with a verified email address", async () => {
    const who = await newcomer("checked");
    signIn(who);
    viewer.verified = false;
    const refused = await startByRoute();
    expect(refused.status).toBe(403);
    expect(await refused.json()).toEqual({ error: "Verify your email address before uploading files." });
    viewer.verified = true;
    const ok = await startByRoute();
    expect(ok.status).toBe(200);
    expect(await ok.json()).toMatchObject({ direct: true, uploadUrl: expect.stringMatching(/^https:\/\/vercel\.com\/api\/blob\//), token: expect.any(String) });
  });
});

describe("links for platforms, and the app's own storage calls", () => {
  it("stores files privately, and gives Instagram a download link for one file that expires", async () => {
    const data = await jpeg();
    const rel = await media.putObject(actor.workspaceId, "for-instagram", "jpg", data, "image/jpeg");
    expect(rel).toBe(`${actor.workspaceId}/for-instagram.jpg`);
    expect(fake.callsTo("put").at(-1)).toMatchObject({ pathname: `media/${rel}`, options: { access: "private", contentType: "image/jpeg", addRandomSuffix: false, allowOverwrite: true } });

    const link = new URL(await media.temporaryPublicUrl(rel));
    expect(link.origin + link.pathname).toBe(`https://teststore123.private.blob.vercel-storage.com/media/${rel}`);
    expect(Number(link.searchParams.get("vercel-blob-valid-until"))).toBeGreaterThan(Date.now() + 119 * 60_000);
    expect(Number(link.searchParams.get("vercel-blob-valid-until"))).toBeLessThanOrEqual(Date.now() + 120 * 60_000);
    const res = await fake.fetch(link);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(data)).toBe(true);

    // The link can't be turned into one for another file.
    const otherRel = await media.putObject(other.workspaceId, "private", "jpg", data, "image/jpeg");
    expect((await fake.fetch(link.toString().replace(rel, otherRel))).status).toBe(403);
    expect(fake.requests.at(-1)!.reason).toBe("signature does not match");

    later(2 * 3600_000 + 1000);
    expect((await fake.fetch(link)).status).toBe(403);
    expect(fake.requests.at(-1)!.reason).toBe("expired");
  });

  it("signs download links with one key for the whole store, renewed before it lapses", async () => {
    const rel = await media.putObject(actor.workspaceId, "key-reuse", "jpg", await jpeg(100), "image/jpeg");
    const issued = () => fake.callsTo("issueSignedToken").filter((c) => (c.options.operations as string[]).includes("get"));
    await media.temporaryPublicUrl(rel);
    const count = issued().length;
    await media.temporaryPublicUrl(rel);
    await media.temporaryPublicUrl(rel, 6 * 3600);
    expect(issued().length).toBe(count);
    expect(issued().at(-1)!.options).toMatchObject({ operations: ["get"] });
    expect(issued().at(-1)!.options.pathname).toBeUndefined();
    // Close to the key's end, a new one is issued (Vercel allows keys up to 7 days).
    later(23 * 3600_000);
    const fresh = new URL(await media.temporaryPublicUrl(rel));
    expect(issued().length).toBe(count + 1);
    expect((issued().at(-1)!.options.validUntil as number) - Date.now()).toBeLessThanOrEqual(7 * 24 * 3600_000);
    expect((await fake.fetch(fresh)).status).toBe(200);
  });

  it("reads files whole or just their start, and knows when one is missing", async () => {
    const data = await jpeg(900);
    const rel = await media.putObject(actor.workspaceId, "readme", "jpg", data, "image/jpeg");
    expect((await media.getObject(rel)).equals(data)).toBe(true);
    expect(await media.objectSize(rel)).toBe(data.length);
    expect((await media.readObjectStart(rel, 3)).equals(Buffer.from([0xff, 0xd8, 0xff]))).toBe(true);
    expect(await media.objectSize(`${actor.workspaceId}/missing.jpg`)).toBeNull();
    await expect(media.getObject(`${actor.workspaceId}/missing.jpg`)).rejects.toThrow(/not found/);

    // A server that ignores the range: the read stops once it has enough.
    const big = Buffer.concat([data, Buffer.alloc(1_000_000)]);
    const bigRel = await media.putObject(actor.workspaceId, "big", "jpg", big, "image/jpeg");
    fake.ignoreRange = true;
    const start = await media.readObjectStart(bigRel, 100_000);
    expect(start.equals(big.subarray(0, 100_000))).toBe(true);
    expect(fake.chunksSent).toBeLessThan(5);
  });

  it("deletes files, counts one that's already gone as deleted, and reports any other failure", async () => {
    const rel = await media.putObject(actor.workspaceId, "to-delete", "jpg", await jpeg(50), "image/jpeg");
    await media.removeObject(rel);
    expect(fake.objects.has(`media/${rel}`)).toBe(false);
    fake.failNext("del", new BlobNotFoundError());
    await expect(media.removeObject(rel)).resolves.toBeUndefined();
    // Storage down: the caller has to know, so a file that still takes up space isn't forgotten.
    fake.failNext("del", new Error("Vercel Blob: The blob service is currently not available. Please try again."));
    await expect(media.removeObject(rel)).rejects.toThrow(/not available/);
  });

  it("turns the SDK's long retries down, so a job run doesn't time out on a storage outage", () => {
    expect(process.env.VERCEL_BLOB_RETRIES).toBe("2");
  });
});

describe("showing files in the app", () => {
  const view = (id: string) => viewMedia(new Request(`http://localhost:3000/api/media/${id}`), { params: Promise.resolve({ id }) });

  it("sends a workspace member to a signed link for the file, which the browser may reuse for most of its life", async () => {
    const data = await jpeg(300);
    const rel = await media.putObject(actor.workspaceId, "shown", "jpg", data, "image/jpeg");
    const asset = await db.mediaAsset.create({ data: { workspaceId: actor.workspaceId, storagePath: rel, fileName: "shown.jpg", mimeType: "image/jpeg", sizeBytes: data.length, createdById: actor.userId } });

    viewer.workspaceId = actor.workspaceId;
    const res = await view(asset.id);
    expect(res.status).toBe(302);
    // 5 hours, so thumbnails aren't downloaded again every hour.
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=18000");
    const link = new URL(res.headers.get("Location")!);
    expect(link.origin + link.pathname).toBe(`https://teststore123.private.blob.vercel-storage.com/media/${rel}`);
    // Valid for 6 hours: an hour beyond the time the browser may reuse the redirect.
    expect(Number(link.searchParams.get("vercel-blob-valid-until"))).toBeGreaterThan(Date.now() + 5.9 * 3600_000);
    const file = await fake.fetch(link);
    expect(file.status).toBe(200);
    expect(Buffer.from(await file.arrayBuffer()).equals(data)).toBe(true);

    // Other workspaces and signed-out visitors don't get a link.
    viewer.workspaceId = other.workspaceId;
    expect((await view(asset.id)).status).toBe(404);
    viewer.workspaceId = "";
    expect((await view(asset.id)).status).toBe(401);
  });

  it("sends small photos for the Photo and Video makers from the app itself, so drawing them needs no storage CORS", async () => {
    const data = await jpeg(300);
    const rel = await media.putObject(actor.workspaceId, "canvas", "jpg", data, "image/jpeg");
    const photo = await db.mediaAsset.create({ data: { workspaceId: actor.workspaceId, storagePath: rel, fileName: "canvas.jpg", mimeType: "image/jpeg", sizeBytes: data.length, createdById: actor.userId } });
    const forCanvas = (id: string) => viewMedia(new Request(`http://localhost:3000/api/media/${id}?canvas=1`), { params: Promise.resolve({ id }) });
    viewer.workspaceId = actor.workspaceId;

    const res = await forCanvas(photo.id);
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("image/jpeg");
    expect(Buffer.from(await res.arrayBuffer()).equals(data)).toBe(true);

    // Over 4 MB (Vercel's response limit is 4.5 MB): the signed link, as for any other view.
    const big = await db.mediaAsset.create({ data: { workspaceId: actor.workspaceId, storagePath: rel, fileName: "big.jpg", mimeType: "image/jpeg", sizeBytes: 5 * 1024 * 1024, createdById: actor.userId } });
    expect((await forCanvas(big.id)).status).toBe(302);
    // Only for the makers: a plain view of the small photo still redirects.
    expect((await view(photo.id)).status).toBe(302);
    // Still members only.
    viewer.workspaceId = other.workspaceId;
    expect((await forCanvas(photo.id)).status).toBe(404);
  });

  it("says storage is unavailable when no link can be made", async () => {
    const rel = await media.putObject(actor.workspaceId, "unsigned", "jpg", await jpeg(50), "image/jpeg");
    const asset = await db.mediaAsset.create({ data: { workspaceId: actor.workspaceId, storagePath: rel, fileName: "u.jpg", mimeType: "image/jpeg", sizeBytes: 10, createdById: actor.userId } });
    viewer.workspaceId = actor.workspaceId;
    later(8 * 24 * 3600_000); // past any signing key, so a new one is needed
    fake.failNext("issueSignedToken", new Error("Vercel Blob: This store has been suspended."));
    expect((await view(asset.id)).status).toBe(503);
  });
});
