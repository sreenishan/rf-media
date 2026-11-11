import { afterAll, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

/**
 * Storage limits: a workspace can't use more than its share of file storage, and all workspaces
 * together can't fill the store, counting uploads still on their way. Uploads through the app
 * (POST /api/media) are held to the same limits and the same hourly allowance as uploads straight to
 * storage. Storage here is local disk, the default in tests.
 */
const viewer = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("@/lib/workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspace")>()),
  getWorkspaceContext: async () => viewer.ctx,
}));

import { db } from "@/lib/db";
import { removeObject, uploadPath } from "@/lib/media";
import { STORE_FULL, cancelUpload, reserveUpload, storageLimits, storageUsed, uploadFinished } from "@/lib/storage-quota";
import { POST as uploadThroughApp } from "@/app/api/media/route";

const MB = 1024 * 1024;
const LOCAL_ROOT = path.join(process.cwd(), "storage", "media");

type Member = { workspaceId: string; userId: string };
const workspaceIds: string[] = [];
async function member(name: string): Promise<Member> {
  const u = await db.user.create({ data: { email: `${name}${Date.now()}@quota.test`, name, passwordHash: "x", emailVerifiedAt: new Date() } });
  const ws = await db.workspace.create({ data: { name: `${name} workspace`, ownerUserId: u.id } });
  await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: u.id, role: "owner" } });
  await db.subscription.create({ data: { workspaceId: ws.id, planId: "growth", status: "trialing", currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 14 * 86400_000) } });
  workspaceIds.push(ws.id);
  return { workspaceId: ws.id, userId: u.id };
}

afterAll(async () => {
  // Large made-up files would count against the store's limit in other test files, and other tests
  // (the weekly digest) go through every workspace.
  await db.job.deleteMany({ where: { type: "cleanup_media", workspaceId: { in: workspaceIds } } });
  await db.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
  for (const id of workspaceIds) await rm(path.join(LOCAL_ROOT, id), { recursive: true, force: true });
});

const soon = () => new Date(Date.now() + 3600_000);
const hold = (m: Member, name: string, sizeBytes: number, limits: Parameters<typeof reserveUpload>[1]) =>
  reserveUpload({ workspaceId: m.workspaceId, storagePath: uploadPath(m.workspaceId, name, "mp4"), sizeBytes, deleteUnfinishedAt: soon() }, limits);
const holdJob = (storagePath: string) => db.job.findUnique({ where: { idempotencyKey: `upload-cleanup:${storagePath}` } });
/** A library file that takes up space, without storing anything. */
const madeUpFile = (m: Member, name: string, sizeBytes: number) =>
  db.mediaAsset.create({ data: { workspaceId: m.workspaceId, storagePath: `${m.workspaceId}/${name}`, fileName: name, mimeType: "video/mp4", sizeBytes, createdById: m.userId } });

describe("storage limits", () => {
  it("are 500 MB per workspace and, on Vercel Blob, 900 MB for the whole store, unless set", () => {
    expect(storageLimits({ STORAGE_DRIVER: "vercel-blob" })).toEqual({ workspaceBytes: 500 * MB, totalBytes: 900 * MB });
    expect(storageLimits({ STORAGE_DRIVER: "s3" })).toEqual({ workspaceBytes: 500 * MB, totalBytes: null });
    expect(storageLimits({ STORAGE_DRIVER: "s3", STORAGE_WORKSPACE_LIMIT_MB: 2048, STORAGE_TOTAL_LIMIT_MB: 9000 })).toEqual({ workspaceBytes: 2048 * MB, totalBytes: 9000 * MB });
    // 0 turns a limit off.
    expect(storageLimits({ STORAGE_DRIVER: "vercel-blob", STORAGE_WORKSPACE_LIMIT_MB: 0, STORAGE_TOTAL_LIMIT_MB: 0 })).toEqual({ workspaceBytes: null, totalBytes: null });
    // These tests' own settings: local disk.
    expect(storageLimits()).toEqual({ workspaceBytes: 500 * MB, totalBytes: null });
  });

  it("hold an upload's room from the start, count it until it's in the library, and refuse what doesn't fit", async () => {
    const m = await member("holder");
    const limits = { workspaceBytes: 1 * MB, totalBytes: null };
    const first = uploadPath(m.workspaceId, "first", "mp4");
    expect(await hold(m, "first", 600_000, limits)).toBeNull();
    // The hold is the upload's cleanup job: it deletes the file if the upload is never finished.
    const job = await holdJob(first);
    expect(job).toMatchObject({ type: "cleanup_media", status: "queued", workspaceId: m.workspaceId, maxAttempts: 8 });
    expect(job!.runAt.getTime()).toBeGreaterThan(Date.now() + 59 * 60_000);
    expect(JSON.parse(job!.payload)).toEqual({ paths: [first], ifUnreferenced: true, sizeBytes: 600_000 });
    expect(await storageUsed(m.workspaceId)).toEqual({ stored: 0, pending: 600_000 });

    // With the first still on its way, a second doesn't fit, and nothing is held for it.
    expect(await hold(m, "second", 500_000, limits)).toBe(
      "This file doesn't fit in the 0.4 MB left of this workspace's 1 MB of file storage. Delete files you no longer need in Photos & videos, then try again. Uploads that didn't finish free their space within about an hour.",
    );
    expect(await holdJob(uploadPath(m.workspaceId, "second", "mp4"))).toBeNull();

    // Finished: the file counts in the library instead, and its cleanup job has nothing left to do.
    await db.mediaAsset.create({ data: { workspaceId: m.workspaceId, storagePath: first, fileName: "first.mp4", mimeType: "video/mp4", sizeBytes: 600_000, createdById: m.userId } });
    await uploadFinished(first);
    expect((await holdJob(first))!.status).toBe("succeeded");
    expect(await storageUsed(m.workspaceId)).toEqual({ stored: 600_000, pending: 0 });
    expect(await hold(m, "second", 500_000, limits)).toBe(
      "This file doesn't fit in the 0.4 MB left of this workspace's 1 MB of file storage. Delete files you no longer need in Photos & videos, then try again.",
    );

    // Full up.
    await madeUpFile(m, "rest.mp4", 1 * MB - 600_000);
    expect(await hold(m, "third", 1000, limits)).toBe("This workspace has used its 1 MB of file storage. Delete files you no longer need in Photos & videos, then try again.");
    // Another workspace isn't affected.
    expect(await hold(await member("neighbour"), "fine", 600_000, limits)).toBeNull();
  });

  it("keep all workspaces together under the store's limit", async () => {
    const [a, b] = [await member("tenant-a"), await member("tenant-b")];
    const now = await storageUsed();
    const limits = { workspaceBytes: null, totalBytes: now.stored + now.pending + 1 * MB };
    expect(await hold(b, "fill", 800_000, limits)).toBeNull();
    expect(await hold(a, "late", 300_000, limits)).toBe(STORE_FULL);
    expect(STORE_FULL).toBe("File storage is full right now. Delete files you no longer need in Photos & videos, or try again later.");
    // An upload that never got its link lets go of its room.
    await cancelUpload(uploadPath(b.workspaceId, "fill", "mp4"));
    expect(await hold(a, "late", 300_000, limits)).toBeNull();
  });

  it("let in only what fits when uploads start at the same moment", async () => {
    const m = await member("rush");
    const limits = { workspaceBytes: 1 * MB, totalBytes: null };
    const results = await Promise.all(Array.from({ length: 5 }, (_, i) => hold(m, `rush-${i}`, 400_000, limits)));
    const letIn = results.filter((r) => r === null).length;
    expect(letIn).toBeLessThanOrEqual(2);
    const used = await storageUsed(m.workspaceId);
    expect(used.stored + used.pending).toBe(letIn * 400_000);
  });
});

describe("uploading through the app (POST /api/media)", () => {
  const signIn = (m: Member) => {
    viewer.ctx = { user: { id: m.userId }, workspace: { id: m.workspaceId }, role: "owner", can: () => true };
  };
  const png = async (width: number, name: string) => new File([new Uint8Array(await sharp({ create: { width, height: 40, channels: 3, background: "#228844" } }).png().toBuffer())], name, { type: "image/png" });
  const send = (file: File) => {
    const form = new FormData();
    form.set("file", file);
    return uploadThroughApp(new Request("http://localhost:3000/api/media", { method: "POST", body: form }));
  };

  it("adds the file to the library, holding its room only while it's stored", async () => {
    const m = await member("app-upload");
    signIn(m);
    const res = await send(await png(64, "logo.png"));
    expect(res.status).toBe(200);
    const { asset } = (await res.json()) as { asset: { id: string; storagePath: string } };
    expect(asset).toMatchObject({ workspaceId: m.workspaceId, mimeType: "image/png", width: 64, height: 40 });
    expect(asset.storagePath).toBe(`${m.workspaceId}/${asset.id}.png`);
    expect(existsSync(path.join(LOCAL_ROOT, asset.storagePath))).toBe(true);
    expect((await holdJob(asset.storagePath))!.status).toBe("succeeded");
    expect((await storageUsed(m.workspaceId)).pending).toBe(0);
  });

  it("refuses a file there's no room for, before storing anything", async () => {
    const m = await member("app-full");
    signIn(m);
    await madeUpFile(m, "big.mp4", 500 * MB - 100);
    const res = await send(await png(65, "one-more.png"));
    expect(res.status).toBe(413);
    expect(await res.json()).toEqual({ error: "This workspace has used its 500 MB of file storage. Delete files you no longer need in Photos & videos, then try again." });
    expect(await db.mediaAsset.count({ where: { workspaceId: m.workspaceId } })).toBe(1);
    expect(await db.job.count({ where: { type: "cleanup_media", workspaceId: m.workspaceId } })).toBe(0);
    expect(existsSync(path.join(LOCAL_ROOT, m.workspaceId))).toBe(false);
  });

  it("shares the hourly allowance with uploads straight to storage, and doesn't count files already in the library", async () => {
    const m = await member("app-busy");
    signIn(m);
    const badge = await png(66, "badge.png");
    expect((await send(badge)).status).toBe(200);
    // The same allowance as lib/direct-upload: 200 uploads an hour per person.
    await db.rateLimit.update({ where: { key: `media-upload:${m.userId}` }, data: { count: 200 } });
    const res = await send(await png(67, "another.png"));
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: "That's a lot of uploads in an hour. Try again a little later." });
    // A file already in the library is answered from there, without counting as an upload.
    const again = await send(badge);
    expect(again.status).toBe(200);
    expect(await again.json()).toMatchObject({ duplicate: true });
  });
});

describe("deleting stored files", () => {
  it("counts a file that's already gone as deleted, and reports any other failure", async () => {
    const m = await member("remover");
    await expect(removeObject(`${m.workspaceId}/never-stored.png`)).resolves.toBeUndefined();
    // Something in the way that can't be deleted (a folder where the file should be) is reported, not ignored.
    const stuck = `${m.workspaceId}/stuck.png`;
    await mkdir(path.join(LOCAL_ROOT, stuck), { recursive: true });
    await expect(removeObject(stuck)).rejects.toThrow();
  });
});
