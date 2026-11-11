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

const viewer = vi.hoisted(() => ({ workspaceId: "" }));
vi.mock("@/lib/workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspace")>()),
  getWorkspaceContext: async () => (viewer.workspaceId ? { workspace: { id: viewer.workspaceId } } : null),
}));

const BLOB_ENV: Record<string, string> = { STORAGE_DRIVER: "vercel-blob", BLOB_STORE_ID: "store_teststore123" };
const before = Object.fromEntries(Object.keys(BLOB_ENV).map((k) => [k, process.env[k]]));
Object.assign(process.env, BLOB_ENV);
vi.resetModules();
const { db } = await import("@/lib/db");
const media = await import("@/lib/media");
const { startDirectUpload, finishDirectUpload } = await import("@/lib/direct-upload");
const { GET: viewMedia } = await import("@/app/api/media/[id]/route");

afterAll(() => {
  for (const [k, v] of Object.entries(before)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});
afterEach(() => {
  vi.useRealTimers();
  fake.ignoreRange = false;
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

  it("deletes files, and doesn't fail when storage can't", async () => {
    const rel = await media.putObject(actor.workspaceId, "to-delete", "jpg", await jpeg(50), "image/jpeg");
    await media.removeObject(rel);
    expect(fake.objects.has(`media/${rel}`)).toBe(false);
    fake.failNext("del", new Error("Vercel Blob: The blob service is currently not available. Please try again."));
    await expect(media.removeObject(rel)).resolves.toBeUndefined();
  });

  it("turns the SDK's long retries down, so a job run doesn't time out on a storage outage", () => {
    expect(process.env.VERCEL_BLOB_RETRIES).toBe("2");
  });
});

describe("showing files in the app", () => {
  const view = (id: string) => viewMedia(new Request(`http://localhost:3000/api/media/${id}`), { params: Promise.resolve({ id }) });

  it("sends a workspace member to a signed link for the file, which the browser may reuse for an hour", async () => {
    const data = await jpeg(300);
    const rel = await media.putObject(actor.workspaceId, "shown", "jpg", data, "image/jpeg");
    const asset = await db.mediaAsset.create({ data: { workspaceId: actor.workspaceId, storagePath: rel, fileName: "shown.jpg", mimeType: "image/jpeg", sizeBytes: data.length, createdById: actor.userId } });

    viewer.workspaceId = actor.workspaceId;
    const res = await view(asset.id);
    expect(res.status).toBe(302);
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=3600");
    const link = new URL(res.headers.get("Location")!);
    expect(link.origin + link.pathname).toBe(`https://teststore123.private.blob.vercel-storage.com/media/${rel}`);
    // Valid for 6 hours: well beyond the hour the browser may reuse the redirect.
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

  it("says storage is unavailable when no link can be made", async () => {
    const rel = await media.putObject(actor.workspaceId, "unsigned", "jpg", await jpeg(50), "image/jpeg");
    const asset = await db.mediaAsset.create({ data: { workspaceId: actor.workspaceId, storagePath: rel, fileName: "u.jpg", mimeType: "image/jpeg", sizeBytes: 10, createdById: actor.userId } });
    viewer.workspaceId = actor.workspaceId;
    later(8 * 24 * 3600_000); // past any signing key, so a new one is needed
    fake.failNext("issueSignedToken", new Error("Vercel Blob: This store has been suspended."));
    expect((await view(asset.id)).status).toBe(503);
  });
});
