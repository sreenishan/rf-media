import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";

/**
 * Files the app stops using are always deleted from storage: a file deleted from the library (with the
 * copies made for Instagram and Facebook), every file of a deleted workspace, and any delete storage
 * refused at the time, which a background job keeps trying. Storage is a fake private Vercel Blob
 * store (tests/helpers/fake-blob), switched on for this file only.
 */
const { fake } = await vi.hoisted(async () => {
  const { FakeBlob } = await import("./helpers/fake-blob");
  return { fake: new FakeBlob("cleanupstore") };
});
vi.mock("@vercel/blob", async (importOriginal) => fake.sdk(await importOriginal<typeof import("@vercel/blob")>()));

// Server actions run as the member signed in here.
const session = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("@/lib/workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspace")>()),
  authorize: async () => session.ctx,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => undefined, delete: () => undefined }),
  headers: async () => new Headers(),
}));

const BLOB_ENV: Record<string, string> = { STORAGE_DRIVER: "vercel-blob", BLOB_STORE_ID: "store_cleanupstore" };
const before = Object.fromEntries(Object.keys(BLOB_ENV).map((k) => [k, process.env[k]]));
Object.assign(process.env, BLOB_ENV);
vi.resetModules();
const { db } = await import("@/lib/db");
const media = await import("@/lib/media");
const { enqueueCleanup } = await import("@/lib/media-cleanup");
const { runDueJobs } = await import("@/lib/jobs/runner");
const { deleteAsset } = await import("@/app/app/media/actions");
const { deleteWorkspace } = await import("@/app/app/settings/actions");

const workspaceIds: string[] = [];
afterAll(async () => {
  await db.job.deleteMany({ where: { type: "cleanup_media", workspaceId: { in: workspaceIds } } });
  await db.workspace.deleteMany({ where: { id: { in: workspaceIds } } });
  for (const [k, v] of Object.entries(before)) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
});
afterEach(() => {
  vi.useRealTimers();
  fake.recover();
  fake.onCall = null;
});

type Member = { workspaceId: string; userId: string; name: string };
async function member(name: string): Promise<Member> {
  const u = await db.user.create({ data: { email: `${name}${Date.now()}@cleanup.test`, name, passwordHash: "x", emailVerifiedAt: new Date() } });
  const ws = await db.workspace.create({ data: { name: `${name} workspace`, ownerUserId: u.id } });
  await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: u.id, role: "owner" } });
  workspaceIds.push(ws.id);
  return { workspaceId: ws.id, userId: u.id, name: ws.name };
}
const signIn = (m: Member) => {
  session.ctx = { user: { id: m.userId }, workspace: { id: m.workspaceId, name: m.name, ownerUserId: m.userId }, role: "owner", memberships: [], can: () => true };
};

/** A file in the library, stored together with the copies made for platforms. */
async function libraryFile(m: Member, name: string, mimeType: "image/png" | "video/mp4", copies: string[] = []) {
  const rel = await media.putObject(m.workspaceId, randomUUID(), mimeType === "image/png" ? "png" : "mp4", Buffer.from(name), mimeType);
  for (const v of copies) await media.putObjectAt(media.variantPath(rel, v, "jpg"), Buffer.from(`${name} for ${v}`), "image/jpeg");
  return db.mediaAsset.create({ data: { workspaceId: m.workspaceId, storagePath: rel, fileName: name, mimeType, sizeBytes: name.length, createdById: m.userId } });
}
const stored = (rel: string) => fake.objects.has(`media/${rel}`);
const unavailable = () => new Error("Vercel Blob: The blob service is currently not available. Please try again.");
const later = (ms: number) => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(Date.now() + ms);
};
const runCleanups = () => runDueJobs(50, { types: ["cleanup_media"] });

describe("deleting a file from the library", () => {
  it("deletes the file and its Instagram and Facebook copies from storage", async () => {
    const m = await member("tidy");
    const asset = await libraryFile(m, "shop.png", "image/png", ["ig", "fb"]);
    signIn(m);
    expect(await deleteAsset({ id: asset.id })).toEqual({ ok: true, message: "File deleted." });
    for (const p of [asset.storagePath, media.variantPath(asset.storagePath, "ig", "jpg"), media.variantPath(asset.storagePath, "fb", "jpg")]) expect(stored(p)).toBe(false);
    expect(await db.job.count({ where: { idempotencyKey: `media-cleanup:${asset.id}` } })).toBe(0);
  });

  it("leaves what storage refuses to a job that keeps trying, and still says the file is deleted", async () => {
    const m = await member("outage");
    const asset = await libraryFile(m, "menu.png", "image/png", ["ig"]);
    const copy = media.variantPath(asset.storagePath, "ig", "jpg");
    fake.failAlways("del", `media/${copy}`, unavailable());
    signIn(m);
    expect(await deleteAsset({ id: asset.id })).toEqual({ ok: true, message: "File deleted." });
    expect(await db.mediaAsset.count({ where: { id: asset.id } })).toBe(0);
    expect(stored(asset.storagePath)).toBe(false);
    expect(stored(copy)).toBe(true);
    const job = await db.job.findUniqueOrThrow({ where: { idempotencyKey: `media-cleanup:${asset.id}` } });
    expect(job).toMatchObject({ type: "cleanup_media", status: "queued", workspaceId: m.workspaceId, maxAttempts: 8 });
    expect(JSON.parse(job.payload)).toEqual({ paths: [copy] });

    // Still refused: it's tried again later, with backoff.
    await runCleanups();
    const retry = await db.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(retry).toMatchObject({ status: "queued", attempts: 1, lastError: expect.stringMatching(/^Storage couldn't delete 1 file: .*not available/) });
    expect(retry.runAt.getTime()).toBeGreaterThan(Date.now() + 50_000);
    expect(stored(copy)).toBe(true);

    // Storage is back: the next try deletes it.
    fake.recover();
    later(2 * 60_000);
    await runCleanups();
    expect((await db.job.findUniqueOrThrow({ where: { id: job.id } })).status).toBe("succeeded");
    expect(stored(copy)).toBe(false);
  });

  it("gives up after 8 tries, leaving a failed job for an administrator to see", async () => {
    const m = await member("stubborn");
    const rel = `${m.workspaceId}/stubborn.png`;
    await media.putObjectAt(rel, Buffer.from("stubborn"), "image/png");
    fake.failAlways("del", `media/${rel}`, unavailable());
    const job = await enqueueCleanup(`media-cleanup:stubborn-${m.workspaceId}`, { paths: [rel] }, { workspaceId: m.workspaceId });
    await db.job.update({ where: { id: job.id }, data: { attempts: 7 } });
    await runCleanups();
    expect(await db.job.findUniqueOrThrow({ where: { id: job.id } })).toMatchObject({ status: "dead", attempts: 8, lastError: expect.stringMatching(/couldn't delete/) });
  });
});

describe("deleting a workspace", () => {
  it("deletes all its files from storage, with jobs of 100 paths that outlive the workspace", async () => {
    const m = await member("closing");
    for (let i = 0; i < 40; i++) await libraryFile(m, `photo-${i}.png`, "image/png", i % 10 === 0 ? ["ig", "fb"] : []);
    for (let i = 0; i < 5; i++) await libraryFile(m, `reel-${i}.mp4`, "video/mp4");
    const files = () => [...fake.objects.keys()].filter((k) => k.startsWith(`media/${m.workspaceId}/`));
    expect(files().length).toBe(45 + 8);
    signIn(m);
    const jobKeys = { startsWith: `workspace-cleanup:${m.workspaceId}:` };

    // Nothing happens when the name doesn't match.
    expect(await deleteWorkspace({ confirmName: "something else" })).toMatchObject({ ok: false });
    expect(await db.job.count({ where: { idempotencyKey: jobKeys } })).toBe(0);

    expect(await deleteWorkspace({ confirmName: m.name })).toMatchObject({ ok: true });
    expect(await db.workspace.count({ where: { id: m.workspaceId } })).toBe(0);
    expect(await db.mediaAsset.count({ where: { workspaceId: m.workspaceId } })).toBe(0);
    // 40 photos with their possible copies, and 5 videos: 125 paths.
    const jobs = await db.job.findMany({ where: { idempotencyKey: jobKeys }, orderBy: { idempotencyKey: "asc" } });
    expect(jobs.map((j) => [j.idempotencyKey, (JSON.parse(j.payload) as { paths: string[] }).paths.length])).toEqual([
      [`workspace-cleanup:${m.workspaceId}:0`, 100],
      [`workspace-cleanup:${m.workspaceId}:1`, 25],
    ]);
    for (const j of jobs) expect(j).toMatchObject({ type: "cleanup_media", status: "queued", workspaceId: m.workspaceId, maxAttempts: 8 });

    await runCleanups();
    expect(files()).toEqual([]);
    expect((await db.job.findMany({ where: { idempotencyKey: jobKeys } })).map((j) => j.status)).toEqual(["succeeded", "succeeded"]);
  });
});

describe("the cleanup job", () => {
  it("keeps a file an upload's own job finds in the library", async () => {
    const m = await member("keeper");
    const asset = await libraryFile(m, "kept.png", "image/png");
    const orphan = `${m.workspaceId}/orphan.png`;
    await media.putObjectAt(orphan, Buffer.from("orphan"), "image/png");
    const job = await enqueueCleanup(`upload-cleanup:check-${m.workspaceId}`, { paths: [asset.storagePath, orphan], ifUnreferenced: true, sizeBytes: 6 }, { workspaceId: m.workspaceId });
    const results = await runCleanups();
    expect(results.find((r) => r.id === job.id)?.outcome).toBe("deleted 1 file, kept 1 file in use");
    expect(stored(asset.storagePath)).toBe(true);
    expect(stored(orphan)).toBe(false);
  });

  it("keeps an unfinished upload counting against the person who started it while storage won't delete it", async () => {
    const m = await member("unfinished");
    const rel = `${m.workspaceId}/unfinished.mp4`;
    await media.putObjectAt(rel, Buffer.from("half a video"), "video/mp4");
    fake.failAlways("del", `media/${rel}`, unavailable());
    const job = await enqueueCleanup(`upload-cleanup:${rel}`, { paths: [rel], ifUnreferenced: true, sizeBytes: 12, userId: m.userId }, { workspaceId: m.workspaceId });
    await runCleanups();
    const after = await db.job.findUniqueOrThrow({ where: { id: job.id } });
    expect(after).toMatchObject({ status: "queued", attempts: 1, lastError: expect.stringMatching(/^Storage couldn't delete 1 file/) });
    // Its size, and whose upload it was, stay with the job until the file is gone.
    expect(JSON.parse(after.payload)).toEqual({ paths: [rel], ifUnreferenced: true, sizeBytes: 12, userId: m.userId });
  });

  it("stops starting deletes once a minute's time is used, and carries on in the next run without using up a try", async () => {
    const m = await member("slow");
    const paths = Array.from({ length: 12 }, (_, i) => `${m.workspaceId}/slow-${i}.png`);
    const more = [`${m.workspaceId}/more-0.png`, `${m.workspaceId}/more-1.png`];
    for (const p of [...paths, ...more]) await media.putObjectAt(p, Buffer.from(p), "image/png");
    const job = await enqueueCleanup(`media-cleanup:slow-${m.workspaceId}`, { paths }, { workspaceId: m.workspaceId });
    const next = await enqueueCleanup(`media-cleanup:more-${m.workspaceId}`, { paths: more }, { workspaceId: m.workspaceId, runAt: new Date(Date.now() + 1) });
    // A minute on (a fresh minute of delete time), each delete takes 3 seconds; cleanup gets 10 seconds a minute.
    later(61_000);
    fake.onCall = (fn) => {
      if (fn === "del") vi.setSystemTime(Date.now() + 3000);
    };
    await runCleanups();
    const after = await db.job.findUniqueOrThrow({ where: { id: job.id } });
    const left = (JSON.parse(after.payload) as { paths: string[] }).paths;
    expect(left.length).toBe(8);
    // When it first had to wait is kept with its list of files (the 24-hour limit counts from it).
    const firstWait = (JSON.parse(after.payload) as { deferredSince?: string }).deferredSince;
    expect(firstWait).toBeTruthy();
    expect(after).toMatchObject({ status: "queued", attempts: 0, lastError: "8 files left to delete." });
    expect(paths.filter(stored).sort()).toEqual([...left].sort());
    // The job after it waits for the next run, untouched, so the run's other jobs (publishing) get their time.
    expect(await db.job.findUniqueOrThrow({ where: { id: next.id } })).toMatchObject({ status: "queued", attempts: 0, lastError: expect.stringMatching(/next run/) });
    expect(more.every(stored)).toBe(true);

    // The next runs, a minute apart, carry on until all are gone.
    const pending = async () => (await db.job.count({ where: { id: { in: [job.id, next.id] }, status: "queued" } })) > 0;
    for (let run = 0; run < 5 && (await pending()); run++) {
      vi.setSystemTime(Date.now() + 61_000);
      await runCleanups();
      // The cleanup rewrites its own list each run; the first-wait time survives that.
      const now = await db.job.findUniqueOrThrow({ where: { id: job.id } });
      if (now.status === "queued") expect((JSON.parse(now.payload) as { deferredSince?: string }).deferredSince).toBe(firstWait);
    }
    for (const id of [job.id, next.id]) expect(await db.job.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: "succeeded", attempts: 1 });
    expect([...paths, ...more].some(stored)).toBe(false);
  });
});
