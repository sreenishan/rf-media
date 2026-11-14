import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { existsSync } from "node:fs";
import { mkdir, rm } from "node:fs/promises";
import path from "node:path";
import sharp from "sharp";

/**
 * Storage limits: a workspace, all the workspaces one person owns, and all workspaces together can't
 * use more than their share of file storage, counting uploads still on their way, and one person can't
 * have more than about one large video on its way at once. Uploads are counted: per person per hour,
 * and (with a monthly limit, as on Vercel Blob) per person and for the whole store over 30 days. Both
 * ways of uploading need a verified email address. Storage here is local disk, the default in tests.
 */
const viewer = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("@/lib/workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspace")>()),
  getWorkspaceContext: async () => viewer.ctx,
}));

import { db } from "@/lib/db";
import { removeObject, uploadPath } from "@/lib/media";
import {
  STORE_FULL,
  TOO_MANY_UPLOADS,
  UPLOADS_UNFINISHED,
  ADMIN_UPLOAD_RESERVE,
  allowUpload,
  cancelUpload,
  reserveUpload,
  storageLimits,
  storageUsed,
  uncountUpload,
  uploadAllowances,
  uploadFinished,
  type StorageLimits,
  type UploadAllowances,
} from "@/lib/storage-quota";
import { POST as uploadThroughApp } from "@/app/api/media/route";
import { POST as startDirectUpload } from "@/app/api/media/direct/start/route";

const MB = 1024 * 1024;
const DAY = 24 * 3600_000;
const LOCAL_ROOT = path.join(process.cwd(), "storage", "media");

type Member = { workspaceId: string; userId: string };
const workspaceIds: string[] = [];
let made = 0;
async function person(name: string, verified = true) {
  return db.user.create({ data: { email: `${name.replace(/\W/g, "")}${Date.now()}-${made++}@quota.test`, name, passwordHash: "x", emailVerifiedAt: verified ? new Date() : null } });
}
/** A workspace on a trial, owned by `ownerUserId`, with `editors` as members too. */
async function workspace(ownerUserId: string, name: string, editors: string[] = []) {
  const ws = await db.workspace.create({ data: { name: `${name} workspace`, ownerUserId } });
  await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: ownerUserId, role: "owner" } });
  for (const userId of editors) await db.workspaceMember.create({ data: { workspaceId: ws.id, userId, role: "editor" } });
  await db.subscription.create({ data: { workspaceId: ws.id, planId: "growth", status: "trialing", currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 14 * 86400_000) } });
  workspaceIds.push(ws.id);
  return ws.id;
}
async function member(name: string, verified = true): Promise<Member> {
  const u = await person(name, verified);
  return { workspaceId: await workspace(u.id, name), userId: u.id };
}

afterAll(async () => {
  // Large made-up files would count against the store's limit in other test files, and other tests
  // (the weekly digest) go through every workspace.
  await db.job.deleteMany({ where: { type: "cleanup_media", workspaceId: { in: workspaceIds } } });
  await db.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
  await db.rateLimit.deleteMany({ where: { key: { startsWith: "media-upload-store:" } } });
  for (const id of workspaceIds) await rm(path.join(LOCAL_ROOT, id), { recursive: true, force: true });
});
afterEach(() => {
  vi.useRealTimers();
});

const NO_LIMITS: StorageLimits = { workspaceBytes: null, ownerBytes: null, totalBytes: null, userPendingBytes: null };
const soon = () => new Date(Date.now() + 3600_000);
/** Starts holding room for an upload; limits not given are off. */
const hold = (m: Member, name: string, sizeBytes: number, limits: Partial<StorageLimits>) =>
  reserveUpload({ workspaceId: m.workspaceId, userId: m.userId, storagePath: uploadPath(m.workspaceId, name, "mp4"), sizeBytes, deleteUnfinishedAt: soon() }, { ...NO_LIMITS, ...limits });
const holdJob = (storagePath: string) => db.job.findUnique({ where: { idempotencyKey: `upload-cleanup:${storagePath}` } });
/** A library file that takes up space, without storing anything. */
const madeUpFile = (m: Member, name: string, sizeBytes: number) =>
  db.mediaAsset.create({ data: { workspaceId: m.workspaceId, storagePath: `${m.workspaceId}/${name}`, fileName: name, mimeType: "video/mp4", sizeBytes, createdById: m.userId } });

describe("storage limits", () => {
  it("are 500 MB per workspace and, on Vercel Blob, 500 MB per owner and 900 MB for the whole store, unless set", () => {
    const pending = 350 * MB;
    expect(storageLimits({ STORAGE_DRIVER: "vercel-blob" })).toEqual({ workspaceBytes: 500 * MB, ownerBytes: 500 * MB, totalBytes: 900 * MB, userPendingBytes: pending });
    expect(storageLimits({ STORAGE_DRIVER: "s3" })).toEqual({ workspaceBytes: 500 * MB, ownerBytes: null, totalBytes: null, userPendingBytes: pending });
    expect(storageLimits({ STORAGE_DRIVER: "s3", STORAGE_WORKSPACE_LIMIT_MB: 2048, STORAGE_OWNER_LIMIT_MB: 4096, STORAGE_TOTAL_LIMIT_MB: 9000 })).toEqual({
      workspaceBytes: 2048 * MB,
      ownerBytes: 4096 * MB,
      totalBytes: 9000 * MB,
      userPendingBytes: pending,
    });
    // 0 turns a limit off.
    expect(storageLimits({ STORAGE_DRIVER: "vercel-blob", STORAGE_WORKSPACE_LIMIT_MB: 0, STORAGE_OWNER_LIMIT_MB: 0, STORAGE_TOTAL_LIMIT_MB: 0 })).toEqual({
      workspaceBytes: null,
      ownerBytes: null,
      totalBytes: null,
      userPendingBytes: pending,
    });
    // These tests' own settings: local disk.
    expect(storageLimits()).toEqual({ workspaceBytes: 500 * MB, ownerBytes: null, totalBytes: null, userPendingBytes: pending });
  });

  it("hold an upload's room from the start, count it until it's in the library, and refuse what doesn't fit", async () => {
    const m = await member("holder");
    const limits = { workspaceBytes: 1 * MB };
    const first = uploadPath(m.workspaceId, "first", "mp4");
    expect(await hold(m, "first", 600_000, limits)).toBeNull();
    // The hold is the upload's cleanup job: it deletes the file if the upload is never finished.
    const job = await holdJob(first);
    expect(job).toMatchObject({ type: "cleanup_media", status: "queued", workspaceId: m.workspaceId, maxAttempts: 8 });
    expect(job!.runAt.getTime()).toBeGreaterThan(Date.now() + 59 * 60_000);
    expect(JSON.parse(job!.payload)).toEqual({ paths: [first], ifUnreferenced: true, sizeBytes: 600_000, userId: m.userId });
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
    const limits = { totalBytes: now.stored + now.pending + 1 * MB };
    expect(await hold(b, "fill", 800_000, limits)).toBeNull();
    expect(await hold(a, "late", 300_000, limits)).toBe(STORE_FULL);
    expect(STORE_FULL).toBe("File storage is full right now. Delete files you no longer need in Photos & videos, or try again later.");
    // An upload that never got its link lets go of its room.
    await cancelUpload(uploadPath(b.workspaceId, "fill", "mp4"));
    expect(await hold(a, "late", 300_000, limits)).toBeNull();
  });

  it("let in only what fits when uploads start at the same moment", async () => {
    const m = await member("rush");
    const limits = { workspaceBytes: 1 * MB };
    const results = await Promise.all(Array.from({ length: 5 }, (_, i) => hold(m, `rush-${i}`, 400_000, limits)));
    const letIn = results.filter((r) => r === null).length;
    expect(letIn).toBeLessThanOrEqual(2);
    const used = await storageUsed(m.workspaceId);
    expect(used.stored + used.pending).toBe(letIn * 400_000);
  });

  it("let one person have at most 350 MB on its way, in all their workspaces, so sizes they only announce can't block everyone", async () => {
    const m = await member("announcer");
    const theirOther = { ...m, workspaceId: await workspace(m.userId, "announcer's other") };
    const teammate = await person("teammate");
    await db.workspaceMember.create({ data: { workspaceId: m.workspaceId, userId: teammate.id, role: "editor" } });
    // The defaults: 500 MB per workspace, 350 MB on its way per person.
    const limits = storageLimits();
    expect(await hold(m, "video", 300 * MB, limits)).toBeNull();
    // More from the same person, in a workspace with all its room left: refused, and nothing is held.
    expect(await hold(theirOther, "more", 100 * MB, limits)).toBe(UPLOADS_UNFINISHED);
    expect(UPLOADS_UNFINISHED).toBe("You have uploads that haven't finished yet. Wait for them to finish, or try again in about an hour.");
    expect(await holdJob(uploadPath(theirOther.workspaceId, "more", "mp4"))).toBeNull();
    // Up to 350 MB in all is fine.
    expect(await hold(theirOther, "photo", 50 * MB, limits)).toBeNull();
    // Someone else uploading to the same workspace isn't held back.
    expect(await hold({ workspaceId: m.workspaceId, userId: teammate.id }, "teammate", 100 * MB, limits)).toBeNull();
    // Once the video is in the library, or its cleanup job has run, there's room again.
    await cancelUpload(uploadPath(m.workspaceId, "video", "mp4"));
    expect(await hold(theirOther, "more", 100 * MB, limits)).toBeNull();
  });

  it("count all the workspaces one person owns against one limit, whoever uploads to them", async () => {
    const owner = await member("collector");
    const teammate = await person("helper");
    const second = { workspaceId: await workspace(owner.userId, "collector's second", [teammate.id]), userId: owner.userId };
    const limits = { ownerBytes: 1 * MB };
    await madeUpFile(owner, "kept.mp4", 600_000);
    expect(await hold(second, "first", 300_000, limits)).toBeNull();
    // 200 KB more, in either workspace, doesn't fit in the 1 MB they share.
    const tooMuch = (left: string) =>
      `This file doesn't fit in the ${left} left of the 1 MB of file storage your workspaces share. Delete files you no longer need in Photos & videos, in any of your workspaces, then try again. Uploads that didn't finish free their space within about an hour.`;
    expect(await hold(second, "second", 200_000, limits)).toBe(tooMuch("0.1 MB"));
    expect(await hold(owner, "third", 200_000, limits)).toBe(tooMuch("0.1 MB"));
    // Someone else in one of the owner's workspaces hears whose storage it is.
    expect(await hold({ workspaceId: second.workspaceId, userId: teammate.id }, "theirs", 200_000, limits)).toBe(
      "This file doesn't fit in the 0.1 MB left of the 1 MB of file storage this workspace's owner has for all their workspaces. Delete files you no longer need in Photos & videos, or ask the owner to free up space in their other workspaces, then try again. Uploads that didn't finish free their space within about an hour.",
    );
    // A workspace with another owner isn't affected.
    expect(await hold(await member("next-door"), "fine", 900_000, limits)).toBeNull();

    // Full up.
    await cancelUpload(uploadPath(second.workspaceId, "first", "mp4"));
    await madeUpFile(second, "rest.mp4", 1 * MB - 600_000);
    expect(await hold(owner, "fourth", 1000, limits)).toBe(
      "Your workspaces have used the 1 MB of file storage they share. Delete files you no longer need in Photos & videos, in any of your workspaces, then try again.",
    );
    expect(await hold({ workspaceId: second.workspaceId, userId: teammate.id }, "fifth", 1000, limits)).toBe(
      "This workspace's owner has used the 1 MB of file storage their workspaces share. Delete files you no longer need in Photos & videos, or ask the owner to free up space in their other workspaces, then try again.",
    );
  });
});

describe("counting uploads", () => {
  /** Days far from today, a different stretch for each test, so these counts are the tests' own. */
  const at = (day: number) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.UTC(2031, 0, 1, 12) + day * DAY);
  };
  /** The store's uploads in the 30 days to today, counted the way the app does. */
  const storeCount = async () => {
    const today = Math.floor(Date.now() / DAY);
    const rows = await db.rateLimit.findMany({ where: { key: { in: Array.from({ length: 31 }, (_, i) => `media-upload-store:${today - i}`) } } });
    return rows.reduce((n, r) => n + r.count, 0);
  };
  const countOf = async (key: string) => (await db.rateLimit.findUnique({ where: { key } }))?.count ?? 0;
  const USER_FULL = /^You've uploaded as many files as one person can in 30 days\. You can upload again /;
  const STORE_FULL_MONTH = /^File storage has had all the uploads it allows in 30 days, for all workspaces together\. You can upload again .*\. Files already uploaded keep working\.$/;

  it("allow 1,500 a month for the whole store and 300 per person on Vercel Blob, and no monthly limit elsewhere, unless set", () => {
    expect(uploadAllowances({ STORAGE_DRIVER: "vercel-blob" })).toEqual({ perHour: 200, userPerMonth: 300, storePerMonth: 1500 });
    expect(uploadAllowances({ STORAGE_DRIVER: "s3" })).toEqual({ perHour: 200, userPerMonth: null, storePerMonth: null });
    // A person may start a fifth of the store's.
    expect(uploadAllowances({ STORAGE_DRIVER: "s3", STORAGE_MONTHLY_UPLOADS: 10_000 })).toEqual({ perHour: 200, userPerMonth: 2000, storePerMonth: 10_000 });
    // 0 turns the monthly limits off.
    expect(uploadAllowances({ STORAGE_DRIVER: "vercel-blob", STORAGE_MONTHLY_UPLOADS: 0 })).toEqual({ perHour: 200, userPerMonth: null, storePerMonth: null });
    expect(uploadAllowances()).toEqual({ perHour: 200, userPerMonth: null, storePerMonth: null });
  });

  it("check a person's hour and 30 days before the store's, so what they're refused doesn't use up everyone's uploads", async () => {
    at(0);
    const allowances: UploadAllowances = { perHour: 200, userPerMonth: 3, storePerMonth: 5 };
    const [a, b, c] = [await person("a"), await person("b"), await person("c")];
    for (let i = 0; i < 3; i++) expect(await allowUpload(a.id, allowances)).toBeNull();
    // Their 30 days are used up; the store's count stays at 3.
    expect(await allowUpload(a.id, allowances)).toBe("You've uploaded as many files as one person can in 30 days. You can upload again in about 30 days.");
    expect(await storeCount()).toBe(3);

    // Past their hour: nothing else is counted.
    expect(await allowUpload(c.id, allowances)).toBeNull();
    await db.rateLimit.update({ where: { key: `media-upload:${c.id}` }, data: { count: 200 } });
    expect(await allowUpload(c.id, allowances)).toBe(TOO_MANY_UPLOADS);
    expect(await storeCount()).toBe(4);
    expect(await countOf(`media-upload-month:${c.id}`)).toBe(1);

    // The store's last one, then the store is full for everyone; a refused upload doesn't count against the person.
    expect(await allowUpload(b.id, allowances)).toBeNull();
    expect(await allowUpload(b.id, allowances)).toMatch(STORE_FULL_MONTH);
    expect(await allowUpload(b.id, allowances)).toMatch(/You can upload again in about 31 days\./);
    expect(await storeCount()).toBe(5);
    expect(await countOf(`media-upload-month:${b.id}`)).toBe(1);
  });

  it("keep a reserve for site admins, so throwaway accounts that use up the store's count can't lock the operator out", async () => {
    at(400); // a month no other test counts in
    const allowances: UploadAllowances = { perHour: 200, userPerMonth: 3, storePerMonth: 3 };
    const [stranger, admin] = [await person("stranger"), await person("admin")];
    for (let i = 0; i < 3; i++) expect(await allowUpload(stranger.id, allowances)).toBeNull();
    // The store's count is used up for everyone else...
    expect(await allowUpload((await person("other")).id, allowances)).toMatch(STORE_FULL_MONTH);
    // ...but an admin still has ADMIN_UPLOAD_RESERVE, beyond a person's monthly share too.
    for (let i = 0; i < 5; i++) expect(await allowUpload(admin.id, allowances, { admin: true })).toBeNull();
    expect(await countOf(`media-upload-month:${admin.id}`)).toBe(0);
    expect(await storeCount()).toBe(8);
    // An admin upload turned away gives back only the store's count.
    await uncountUpload(admin.id, allowances, { admin: true });
    expect(await storeCount()).toBe(7);
    expect(ADMIN_UPLOAD_RESERVE).toBe(200);
  });

  it("count the store's uploads over any 30 days, so the end of one month and the start of the next can't add up", async () => {
    const allowances: UploadAllowances = { perHour: 200, userPerMonth: 100, storePerMonth: 5 };
    const u = await person("steady");
    at(100);
    expect(await allowUpload(u.id, allowances)).toBeNull();
    at(129);
    for (let i = 0; i < 4; i++) expect(await allowUpload(u.id, allowances)).toBeNull();
    expect(await allowUpload(u.id, allowances)).toMatch(STORE_FULL_MONTH);
    // A 30-day count that started at noon on day 100 starts again at noon on day 130, and would let 5
    // more in within a day of the last 4. The upload from day 100 still counts until day 131.
    at(130.25);
    expect(await allowUpload(u.id, allowances)).toBe(
      "File storage has had all the uploads it allows in 30 days, for all workspaces together. You can upload again within a day. Files already uploaded keep working.",
    );
    at(131);
    expect(await allowUpload(u.id, allowances)).toBeNull();
    expect(await allowUpload(u.id, allowances)).toMatch(/You can upload again in about 29 days\./);
  });

  it("give back the 30-day counts of an upload turned away before anything was stored, but not the hour's", async () => {
    at(200);
    const allowances: UploadAllowances = { perHour: 200, userPerMonth: 2, storePerMonth: 10 };
    const u = await person("returned");
    expect(await allowUpload(u.id, allowances)).toBeNull();
    expect(await allowUpload(u.id, allowances)).toBeNull();
    await uncountUpload(u.id, allowances);
    expect(await storeCount()).toBe(1);
    expect(await allowUpload(u.id, allowances)).toBeNull();
    expect(await allowUpload(u.id, allowances)).toMatch(USER_FULL);
    expect(await storeCount()).toBe(2);
    expect(await countOf(`media-upload:${u.id}`)).toBe(4);
    // Without monthly limits there's nothing to give back.
    await uncountUpload(u.id, { perHour: 200, userPerMonth: null, storePerMonth: null });
    expect(await countOf(`media-upload-month:${u.id}`)).toBe(2);
    expect(await storeCount()).toBe(2);
    // A count never goes below zero.
    at(250);
    const fresh = await person("fresh");
    expect(await allowUpload(fresh.id, allowances)).toBeNull();
    await uncountUpload(fresh.id, allowances);
    await uncountUpload(fresh.id, allowances);
    expect(await countOf(`media-upload-month:${fresh.id}`)).toBe(0);
    expect(await storeCount()).toBe(0);
  });
});

describe("uploading through the app (POST /api/media)", () => {
  const signIn = (m: Member, verified = true) => {
    viewer.ctx = { user: { id: m.userId, emailVerifiedAt: verified ? new Date() : null }, workspace: { id: m.workspaceId }, role: "owner", can: () => true };
  };
  const png = async (width: number, name: string) => new File([new Uint8Array(await sharp({ create: { width, height: 40, channels: 3, background: "#228844" } }).png().toBuffer())], name, { type: "image/png" });
  const send = (file: File) => {
    const form = new FormData();
    form.set("file", file);
    return uploadThroughApp(new Request("http://localhost:3000/api/media", { method: "POST", body: form }));
  };
  const startDirect = (body: unknown) =>
    startDirectUpload(new Request("http://localhost:3000/api/media/direct/start", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }));

  it("adds the file to the library, holding its room only while it's stored", async () => {
    const m = await member("app-upload");
    signIn(m);
    const res = await send(await png(64, "logo.png"));
    expect(res.status).toBe(200);
    const { asset } = (await res.json()) as { asset: { id: string; storagePath: string } };
    expect(asset).toMatchObject({ workspaceId: m.workspaceId, mimeType: "image/png", width: 64, height: 40 });
    expect(asset.storagePath).toBe(`${m.workspaceId}/${asset.id}.png`);
    expect(existsSync(path.join(LOCAL_ROOT, asset.storagePath))).toBe(true);
    const job = await holdJob(asset.storagePath);
    expect(job!.status).toBe("succeeded");
    expect(JSON.parse(job!.payload)).toMatchObject({ userId: m.userId });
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

  it("needs a verified email address, this way and straight to storage, before anything is counted or held", async () => {
    const m = await member("unverified", false);
    signIn(m, false);
    const verifyFirst = { error: "Verify your email address before uploading files." };
    const res = await send(await png(68, "early.png"));
    expect(res.status).toBe(403);
    expect(await res.json()).toEqual(verifyFirst);
    const direct = await startDirect({ fileName: "reel.mp4", mimeType: "video/mp4", sizeBytes: 5_000_000 });
    expect(direct.status).toBe(403);
    expect(await direct.json()).toEqual(verifyFirst);
    expect(await db.rateLimit.count({ where: { key: `media-upload:${m.userId}` } })).toBe(0);
    expect(await db.job.count({ where: { type: "cleanup_media", workspaceId: m.workspaceId } })).toBe(0);
    expect(existsSync(path.join(LOCAL_ROOT, m.workspaceId))).toBe(false);

    // Verified: both work (on local disk, which has no direct uploads, the app takes the file itself).
    await db.user.update({ where: { id: m.userId }, data: { emailVerifiedAt: new Date() } });
    signIn(m);
    expect((await send(await png(68, "early.png"))).status).toBe(200);
    const ok = await startDirect({ fileName: "reel.mp4", mimeType: "video/mp4", sizeBytes: 5_000_000 });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ direct: false });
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
