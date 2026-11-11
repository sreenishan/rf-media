import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import sharp from "sharp";
import { FakeS3 } from "./helpers/fake-s3";

/**
 * Uploads straight to the storage bucket, and the bucket links Instagram downloads from, against a
 * fake S3 server that checks presigned-link signatures the way S3 and R2 do. Storage is switched to
 * s3 for this file only: the app's modules are imported after the switch, and it's undone at the end.
 */
const creds = { accessKeyId: "test-access-key", secretAccessKey: "test-secret-key" };
const fake = await new FakeS3("rf-test-bucket", creds).start();
const S3_ENV: Record<string, string> = {
  STORAGE_DRIVER: "s3",
  S3_BUCKET: "rf-test-bucket",
  S3_REGION: "auto",
  S3_ENDPOINT: fake.url,
  S3_ACCESS_KEY_ID: creds.accessKeyId,
  S3_SECRET_ACCESS_KEY: creds.secretAccessKey,
  S3_FORCE_PATH_STYLE: "true",
};
const before = Object.fromEntries(Object.keys(S3_ENV).map((k) => [k, process.env[k]]));
Object.assign(process.env, S3_ENV);
vi.resetModules();
const { db } = await import("@/lib/db");
const media = await import("@/lib/media");
const quota = await import("@/lib/storage-quota");
const { startDirectUpload, finishDirectUpload } = await import("@/lib/direct-upload");

afterAll(async () => {
  await fake.stop();
  await db.job.deleteMany({ where: { type: "cleanup_media", workspaceId: { in: [actor.workspaceId, other.workspaceId] } } });
  for (const [k, v] of Object.entries(before)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});

let actor: { workspaceId: string; userId: string };
let other: { workspaceId: string; userId: string };
beforeAll(async () => {
  const make = async (name: string) => {
    const u = await db.user.create({ data: { email: `${name}${Date.now()}@example.test`, name, passwordHash: "x", emailVerifiedAt: new Date() } });
    const ws = await db.workspace.create({ data: { name: `${name} workspace`, ownerUserId: u.id } });
    await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: u.id, role: "owner" } });
    return { workspaceId: ws.id, userId: u.id };
  };
  actor = await make("uploader");
  other = await make("someone");
});

const png = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "#3366cc" } }).png().toBuffer();
const mp4 = (bytes: number) => Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypmp42"), Buffer.alloc(bytes - 12)]);

type Link = { uploadUrl: string; headers: Record<string, string>; token: string };
async function linkFor(input: { fileName: string; mimeType: string; sizeBytes: number; sha256?: string }, who = actor): Promise<Link> {
  const start = await startDirectUpload(who, input);
  if (!("uploadUrl" in start)) throw new Error(`expected an upload link, got ${JSON.stringify(start)}`);
  return start;
}
/** What the browser does with the link. */
const send = (link: Link, body: Buffer) => fetch(link.uploadUrl, { method: "PUT", body: new Uint8Array(body), headers: link.headers });
const hasChecksumOptions = (url: URL) => [...url.searchParams.keys()].some((k) => /checksum/i.test(k));

describe("uploads straight to storage", () => {
  it("issues a link for exactly this file, which storage accepts, then adds the file to the library", async () => {
    const data = await png(1200, 900);
    const link = await linkFor({ fileName: "shopfront.png", mimeType: "image/png", sizeBytes: data.length });
    const url = new URL(link.uploadUrl);
    expect(url.origin).toBe(fake.url);
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("content-length;host");
    expect(url.searchParams.get("X-Amz-Expires")).toBe("900");
    // A checksum signed before the file exists would be an empty file's, and storage would refuse the upload.
    expect(hasChecksumOptions(url)).toBe(false);
    expect(link.headers).toEqual({ "Content-Type": "image/png" });

    expect((await send(link, data)).status).toBe(200);
    const asset = await finishDirectUpload(actor, { token: link.token, fileName: "shopfront.png", folder: "Shop", tags: ["front", " "] });
    expect(asset).toMatchObject({ workspaceId: actor.workspaceId, mimeType: "image/png", sizeBytes: data.length, width: 1200, height: 900, folder: "Shop", tags: '["front"]' });
    expect(asset.storagePath).toBe(`${actor.workspaceId}/${asset.id}.png`);
    expect(fake.objects.get(`media/${asset.storagePath}`)!.contentType).toBe("image/png");
    // Finishing again (a retried request) returns the same file.
    expect((await finishDirectUpload(actor, { token: link.token, fileName: "shopfront.png" })).id).toBe(asset.id);
    expect(await db.mediaAsset.count({ where: { id: asset.id } })).toBe(1);
  });

  it("records a video with the size and length the browser read", async () => {
    const data = mp4(50_000);
    const link = await linkFor({ fileName: "reel.mp4", mimeType: "video/mp4", sizeBytes: data.length });
    expect((await send(link, data)).status).toBe(200);
    const asset = await finishDirectUpload(actor, { token: link.token, fileName: "reel.mp4", width: 1080, height: 1920, duration: 12.5 });
    expect(asset).toMatchObject({ mimeType: "video/mp4", width: 1080, height: 1920, durationSeconds: 12.5, sizeBytes: 50_000 });
  });

  it("can't be used to send a different file than the one it was issued for", async () => {
    const link = await linkFor({ fileName: "clip.mp4", mimeType: "video/mp4", sizeBytes: 6000 });
    const res = await send(link, mp4(9000));
    expect(res.status).toBe(403);
    expect(fake.requests.at(-1)!.reason).toBe("signature does not match");
  });

  it("checks the file's own first bytes, and discards one that isn't an image or video", async () => {
    const text = Buffer.from("not really a video ".repeat(200));
    const link = await linkFor({ fileName: "trick.mp4", mimeType: "video/mp4", sizeBytes: text.length });
    expect((await send(link, text)).status).toBe(200);
    const stored = [...fake.objects.keys()].length;
    await expect(finishDirectUpload(actor, { token: link.token, fileName: "trick.mp4" })).rejects.toMatchObject({ status: 415, message: expect.stringMatching(/isn't a supported image or video/) });
    expect(fake.objects.size).toBe(stored - 1);
  });

  it("only finishes uploads it started, for the same person and workspace", async () => {
    const data = await png(400, 400);
    const link = await linkFor({ fileName: "a.png", mimeType: "image/png", sizeBytes: data.length });
    expect((await send(link, data)).status).toBe(200);
    await expect(finishDirectUpload(other, { token: link.token, fileName: "a.png" })).rejects.toMatchObject({ status: 403 });
    const [body, sig] = link.token.split(".");
    const forged = `${Buffer.from(JSON.stringify({ ...JSON.parse(Buffer.from(body!, "base64url").toString()), w: other.workspaceId })).toString("base64url")}.${sig}`;
    await expect(finishDirectUpload(other, { token: forged, fileName: "a.png" })).rejects.toMatchObject({ status: 400, message: expect.stringMatching(/expired/) });
    // A link that was never used: nothing arrived in storage.
    const unused = await linkFor({ fileName: "b.png", mimeType: "image/png", sizeBytes: 1234 });
    await expect(finishDirectUpload(actor, { token: unused.token, fileName: "b.png" })).rejects.toMatchObject({ status: 409, message: expect.stringMatching(/didn't reach storage/) });
  });

  it("refuses unsupported and oversized files before anything is uploaded", async () => {
    await expect(startDirectUpload(actor, { fileName: "doc.pdf", mimeType: "application/pdf", sizeBytes: 5_000_000 })).rejects.toMatchObject({ status: 415 });
    await expect(startDirectUpload(actor, { fileName: "huge.mp4", mimeType: "video/mp4", sizeBytes: 301 * 1024 * 1024 })).rejects.toMatchObject({ status: 413, message: expect.stringMatching(/Max 300 MB/) });
  });

  it("holds the file's room in the workspace's storage until it's finished, and refuses files there's no room for", async () => {
    const MB = 1024 * 1024;
    // A bucket has no limit for one owner's workspaces or all workspaces together, and no monthly
    // upload limits, unless they're set; one person still can't have more than 350 MB on its way.
    expect(quota.storageLimits()).toEqual({ workspaceBytes: 500 * MB, ownerBytes: null, totalBytes: null, userPendingBytes: 350 * MB });
    expect(quota.uploadAllowances()).toEqual({ perHour: 200, userPerMonth: null, storePerMonth: null });
    const data = await png(500, 500);
    const link = await linkFor({ fileName: "held.png", mimeType: "image/png", sizeBytes: data.length });
    const rel = new URL(link.uploadUrl).pathname.slice("/rf-test-bucket/media/".length);
    const hold = await db.job.findUniqueOrThrow({ where: { idempotencyKey: `upload-cleanup:${rel}` } });
    expect(hold).toMatchObject({ type: "cleanup_media", status: "queued", workspaceId: actor.workspaceId });
    expect(JSON.parse(hold.payload)).toEqual({ paths: [rel], ifUnreferenced: true, sizeBytes: data.length, userId: actor.userId });
    expect((await send(link, data)).status).toBe(200);
    expect((await finishDirectUpload(actor, { token: link.token, fileName: "held.png" })).storagePath).toBe(rel);
    expect((await db.job.findUniqueOrThrow({ where: { id: hold.id } })).status).toBe("succeeded");

    const used = await quota.storageUsed(actor.workspaceId);
    const full = await db.mediaAsset.create({
      data: { workspaceId: actor.workspaceId, storagePath: `${actor.workspaceId}/full.mp4`, fileName: "full.mp4", mimeType: "video/mp4", sizeBytes: 500 * MB - used.stored - used.pending, createdById: actor.userId },
    });
    try {
      await expect(startDirectUpload(actor, { fileName: "one-more.mp4", mimeType: "video/mp4", sizeBytes: 6000 })).rejects.toMatchObject({
        status: 413,
        message: expect.stringMatching(/^This workspace has used its 500 MB of file storage\. Delete files you no longer need in Photos & videos, then try again\./),
      });
      // Another workspace isn't affected.
      expect("uploadUrl" in (await startDirectUpload(other, { fileName: "one-more.mp4", mimeType: "video/mp4", sizeBytes: 6000 }))).toBe(true);
    } finally {
      await db.mediaAsset.delete({ where: { id: full.id } });
    }
  });

  it("returns the file already in the library instead of uploading it again", async () => {
    const sha256 = "c".repeat(64);
    const existing = await db.mediaAsset.create({
      data: { workspaceId: actor.workspaceId, storagePath: `${actor.workspaceId}/existing.mp4`, fileName: "existing.mp4", mimeType: "video/mp4", sizeBytes: 10, sha256, createdById: actor.userId },
    });
    const start = await startDirectUpload(actor, { fileName: "same.mp4", mimeType: "video/mp4", sizeBytes: 10, sha256 });
    expect(start).toMatchObject({ direct: true, duplicate: { id: existing.id } });
    expect("uploadUrl" in start).toBe(false);
    // Another workspace's copy doesn't count.
    expect("uploadUrl" in (await startDirectUpload(other, { fileName: "same.mp4", mimeType: "video/mp4", sizeBytes: 10, sha256 }))).toBe(true);
  });
});

describe("storage links for platforms, and the app's own storage calls", () => {
  it("gives Instagram a download link storage accepts, without checksum options", async () => {
    const jpeg = await sharp({ create: { width: 600, height: 600, channels: 3, background: "#aa5500" } }).jpeg().toBuffer();
    const rel = await media.putObject(actor.workspaceId, "for-instagram", "jpg", jpeg, "image/jpeg");
    const url = new URL(await media.temporaryPublicUrl(rel));
    expect(url.searchParams.get("X-Amz-SignedHeaders")).toBe("host");
    expect(hasChecksumOptions(url)).toBe(false);
    const res = await fetch(url);
    expect(res.status).toBe(200);
    expect(Buffer.from(await res.arrayBuffer()).equals(jpeg)).toBe(true);
    // The app's own upload sends no checksum headers either (some S3-compatible stores refuse them).
    const put = fake.requests.find((r) => r.method === "PUT" && r.key.endsWith("for-instagram.jpg"))!;
    expect(Object.keys(put.headers).filter((h) => h.includes("checksum"))).toEqual([]);
    expect(await media.objectSize(rel)).toBe(jpeg.length);
    expect((await media.readObjectStart(rel, 3)).equals(Buffer.from([0xff, 0xd8, 0xff]))).toBe(true);
    expect(await media.objectSize(`${actor.workspaceId}/missing.jpg`)).toBeNull();
  });

  it("stops working once the link expires", async () => {
    const rel = await media.putObject(actor.workspaceId, "short-lived", "jpg", Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3]), "image/jpeg");
    const url = await media.temporaryPublicUrl(rel, 1);
    await new Promise((r) => setTimeout(r, 2100));
    expect((await fetch(url)).status).toBe(403);
    expect(fake.requests.at(-1)!.reason).toBe("expired");
  });
});
