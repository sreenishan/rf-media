import "server-only";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { isSuperAdmin, parseAdminEmails } from "@/lib/admin";
import { parseJson } from "@/lib/json";
import { rateLimit } from "@/lib/rate-limit";
import { CLEANUP_JOB, enqueueCleanup, uploadCleanupKey } from "@/lib/media-cleanup";

/**
 * Limits on stored files and on uploads, so one workspace, one person, or a pile of uploads nobody
 * finished can't fill the store that every workspace shares, or use up its uploads for the month. A
 * Vercel Blob store on the Hobby plan holds 1 GB and takes 2,000 uploads a month, and past either
 * Vercel pauses it for everyone: no file loads, and Instagram can't fetch any post's photos or videos.
 *
 * Space used = the library's files (MediaAsset.sizeBytes) + uploads on their way. An upload holds its
 * size from the moment it's let in, before its link exists, until it's in the library or its cleanup
 * job has run. Holding first and checking after means uploads started at the same moment each see
 * the others' holds, so together they can't get past a limit. The hold is the upload's cleanup job
 * (lib/media-cleanup), so nothing else needs storing.
 *
 * Before its room is held, an upload is counted (allowUpload): each person may start 200 an hour,
 * and with a monthly limit (Vercel Blob) the whole store and each person only so many in 30 days.
 */
const MB = 1024 * 1024;

export type StorageLimits = {
  /** One workspace's files. */
  workspaceBytes: number | null;
  /** The files of all the workspaces one person owns, together. */
  ownerBytes: number | null;
  /** All workspaces' files together. */
  totalBytes: number | null;
  /** One person's uploads still on their way, in every workspace. */
  userPendingBytes: number | null;
};
type LimitSettings = Pick<typeof env, "STORAGE_DRIVER" | "STORAGE_WORKSPACE_LIMIT_MB" | "STORAGE_OWNER_LIMIT_MB" | "STORAGE_TOTAL_LIMIT_MB">;

/**
 * Uploads one person may have on their way at once: a video of the largest size allowed (300 MB) and
 * a few photos. An upload's size counts from its start, before any of it arrives, so without this one
 * person could take everyone's room with uploads they never send.
 */
const USER_PENDING_MB = 350;

/**
 * STORAGE_WORKSPACE_LIMIT_MB (500 by default), STORAGE_OWNER_LIMIT_MB (500 by default on Vercel Blob,
 * so more workspaces don't mean more room) and STORAGE_TOTAL_LIMIT_MB (900 by default on Vercel Blob).
 * 0 = no limit.
 */
export function storageLimits(settings: LimitSettings = env): StorageLimits {
  const blob = settings.STORAGE_DRIVER === "vercel-blob";
  const bytes = (mb: number) => (mb ? mb * MB : null);
  return {
    workspaceBytes: bytes(settings.STORAGE_WORKSPACE_LIMIT_MB ?? 500),
    ownerBytes: bytes(settings.STORAGE_OWNER_LIMIT_MB ?? (blob ? 500 : 0)),
    totalBytes: bytes(settings.STORAGE_TOTAL_LIMIT_MB ?? (blob ? 900 : 0)),
    userPendingBytes: USER_PENDING_MB * MB,
  };
}

type Hold = { workspaceId: string | null; userId: string | null; sizeBytes: number };
/** Every upload's own cleanup job has a key like this (other cleanup jobs, with many paths each, never hold room). */
const HOLD_KEY_PREFIX = uploadCleanupKey("");

/** Uploads on their way, in one workspace or all of them: each one's cleanup job, until it has run. */
async function pendingHolds(workspaceId?: string): Promise<Hold[]> {
  const jobs = await db.job.findMany({
    where: { ...(workspaceId && { workspaceId }), type: CLEANUP_JOB, status: { in: ["queued", "running"] }, idempotencyKey: { startsWith: HOLD_KEY_PREFIX } },
    select: { workspaceId: true, payload: true },
  });
  const holds: Hold[] = [];
  for (const job of jobs) {
    const p = parseJson<{ ifUnreferenced?: unknown; sizeBytes?: unknown; userId?: unknown }>(job.payload, {});
    if (p.ifUnreferenced !== true || typeof p.sizeBytes !== "number" || p.sizeBytes <= 0) continue;
    holds.push({ workspaceId: job.workspaceId, userId: typeof p.userId === "string" ? p.userId : null, sizeBytes: p.sizeBytes });
  }
  return holds;
}

const pendingOf = (holds: Hold[], counts: (hold: Hold) => boolean) => holds.reduce((n, h) => (counts(h) ? n + h.sizeBytes : n), 0);

async function storedBytes(where: Prisma.MediaAssetWhereInput): Promise<number> {
  return (await db.mediaAsset.aggregate({ where, _sum: { sizeBytes: true } }))._sum.sizeBytes ?? 0;
}

/** Space used by one workspace, or by all of them: files in the library, and uploads still on their way. */
export async function storageUsed(workspaceId?: string): Promise<{ stored: number; pending: number }> {
  const [stored, holds] = await Promise.all([storedBytes(workspaceId ? { workspaceId } : {}), pendingHolds(workspaceId)]);
  return { stored, pending: pendingOf(holds, () => true) };
}

const DELETE_FILES = "Delete files you no longer need in Photos & videos";
const UNFINISHED_FREE_UP = " Uploads that didn't finish free their space within about an hour.";
export const STORE_FULL = `File storage is full right now. ${DELETE_FILES}, or try again later.`;
export const UPLOADS_UNFINISHED = "You have uploads that haven't finished yet. Wait for them to finish, or try again in about an hour.";

/** 500 MB, 1.5 GB, 0.4 MB: rounded down, so the space left is never overstated. */
function size(bytes: number) {
  const mb = bytes / MB;
  if (mb >= 1024) return `${Math.floor((mb / 1024) * 10) / 10} GB`;
  return mb >= 10 ? `${Math.floor(mb)} MB` : `${Math.floor(mb * 10) / 10} MB`;
}

function workspaceFull(limit: number, usedBefore: number, pendingBefore: number) {
  const left = limit - usedBefore;
  const what =
    left < MB / 10
      ? `This workspace has used its ${size(limit)} of file storage.`
      : `This file doesn't fit in the ${size(left)} left of this workspace's ${size(limit)} of file storage.`;
  return `${what} ${DELETE_FILES}, then try again.${pendingBefore > 0 ? UNFINISHED_FREE_UP : ""}`;
}

/** The same for all the workspaces one person owns, said to the owner or to someone in one of them. */
function ownerFull(limit: number, usedBefore: number, pendingBefore: number, toOwner: boolean) {
  const left = limit - usedBefore;
  let what: string;
  if (left < MB / 10) what = toOwner ? `Your workspaces have used the ${size(limit)} of file storage they share.` : `This workspace's owner has used the ${size(limit)} of file storage their workspaces share.`;
  else what = `This file doesn't fit in the ${size(left)} left of the ${size(limit)} of file storage ${toOwner ? "your workspaces share" : "this workspace's owner has for all their workspaces"}.`;
  const then = toOwner ? `${DELETE_FILES}, in any of your workspaces, then try again.` : `${DELETE_FILES}, or ask the owner to free up space in their other workspaces, then try again.`;
  return `${what} ${then}${pendingBefore > 0 ? UNFINISHED_FREE_UP : ""}`;
}

type Upload = { workspaceId: string; userId: string; sizeBytes: number };

/** Why there's no room for an upload whose hold is already counted, or null when it fits. */
async function roomProblem(upload: Upload, limits: StorageLimits): Promise<string | null> {
  const { workspaceId, userId, sizeBytes } = upload;
  const { workspaceBytes, ownerBytes, totalBytes, userPendingBytes } = limits;
  // Every upload on its way, read once: they count for their person, workspace, owner and the store.
  const [holds, inWorkspace, inStore, workspace] = await Promise.all([
    pendingHolds(),
    workspaceBytes !== null ? storedBytes({ workspaceId }) : 0,
    totalBytes !== null ? storedBytes({}) : 0,
    ownerBytes !== null ? db.workspace.findUnique({ where: { id: workspaceId }, select: { ownerUserId: true } }) : null,
  ]);
  if (userPendingBytes !== null && pendingOf(holds, (h) => h.userId === userId) > userPendingBytes) return UPLOADS_UNFINISHED;
  if (workspaceBytes !== null) {
    const pending = pendingOf(holds, (h) => h.workspaceId === workspaceId);
    if (inWorkspace + pending > workspaceBytes) return workspaceFull(workspaceBytes, inWorkspace + pending - sizeBytes, pending - sizeBytes);
  }
  if (ownerBytes !== null && workspace) {
    const owner = workspace.ownerUserId;
    const [stored, owned] = await Promise.all([storedBytes({ workspace: { ownerUserId: owner } }), db.workspace.findMany({ where: { ownerUserId: owner }, select: { id: true } })]);
    const ids = new Set(owned.map((w) => w.id));
    const pending = pendingOf(holds, (h) => h.workspaceId !== null && ids.has(h.workspaceId));
    if (stored + pending > ownerBytes) return ownerFull(ownerBytes, stored + pending - sizeBytes, pending - sizeBytes, owner === userId);
  }
  if (totalBytes !== null && inStore + pendingOf(holds, () => true) > totalBytes) return STORE_FULL;
  return null;
}

export type UploadHold = {
  workspaceId: string;
  /** Who's uploading: their uploads on their way count against their own limit too. */
  userId: string;
  storagePath: string;
  sizeBytes: number;
  /** When the file is deleted if it never made it into the library (the upload can't be finished after this). */
  deleteUnfinishedAt: Date;
};

/**
 * Lets an upload in when every limit has room for it, and holds that room until the upload is
 * finished (uploadFinished) or cleaned up. Returns the message to show when there isn't room; nothing
 * is held then.
 */
export async function reserveUpload(upload: UploadHold, limits = storageLimits()): Promise<string | null> {
  const { workspaceId, userId, storagePath, sizeBytes } = upload;
  await enqueueCleanup(uploadCleanupKey(storagePath), { paths: [storagePath], ifUnreferenced: true, sizeBytes, userId }, { runAt: upload.deleteUnfinishedAt, workspaceId });
  let problem: string | null;
  try {
    problem = await roomProblem({ workspaceId, userId, sizeBytes }, limits);
  } catch (err) {
    await cancelUpload(storagePath).catch(() => undefined);
    throw err;
  }
  if (problem) await cancelUpload(storagePath);
  return problem;
}

/**
 * The upload is in the library: its size counts there now, and its cleanup job has nothing to do.
 * Never throws: if this can't be recorded, the job finds the file in the library when it runs, and
 * keeps it.
 */
export async function uploadFinished(storagePath: string): Promise<void> {
  await db.job
    .updateMany({ where: { idempotencyKey: uploadCleanupKey(storagePath), status: "queued" }, data: { status: "succeeded", lastError: null } })
    .catch((err) => console.error("[storage] couldn't record a finished upload", err instanceof Error ? err.message : err));
}

/** An upload that was refused, or never got its link: nothing can arrive, so there's nothing to hold or clean up. */
export async function cancelUpload(storagePath: string): Promise<void> {
  await db.job.deleteMany({ where: { idempotencyKey: uploadCleanupKey(storagePath), status: "queued" } });
}

// ---- How many uploads may start ----

export type UploadAllowances = {
  /** Uploads one person may start in an hour. */
  perHour: number;
  /** Uploads one person may start in 30 days, or null for no limit. */
  userPerMonth: number | null;
  /** Uploads all workspaces together may start in any 30 days, or null for no limit. */
  storePerMonth: number | null;
};
type AllowanceSettings = Pick<typeof env, "STORAGE_DRIVER" | "STORAGE_MONTHLY_UPLOADS">;

/**
 * 200 uploads an hour per person, whichever way they go (straight to storage, or through POST
 * /api/media). STORAGE_MONTHLY_UPLOADS (1,500 by default on Vercel Blob, whose Hobby store takes 2,000
 * a month; the rest is room for the copies made for Instagram and Facebook, which aren't counted):
 * that many in any 30 days for the whole store, and a fifth of it per person (300 by default), so no
 * one person can use up more than a fifth. 0 = no monthly limits.
 */
export function uploadAllowances(settings: AllowanceSettings = env): UploadAllowances {
  const store = settings.STORAGE_MONTHLY_UPLOADS ?? (settings.STORAGE_DRIVER === "vercel-blob" ? 1500 : 0);
  return { perHour: 200, userPerMonth: store ? Math.max(1, Math.floor(store / 5)) : null, storePerMonth: store || null };
}

const DAY_MS = 24 * 3600_000;
/**
 * The store's uploads are counted per day (UTC), and a day's uploads count for the next 30 days as
 * well: whichever 30 days Vercel counts as a month, they never see more than the limit. (A single
 * 30-day window would let the limit through at the end of one window and again at the start of the
 * next, twice the limit within days.)
 */
const STORE_DAYS = 31;
const STORE_KEY = "media-upload-store:";
/** Uploads a month kept for site admins on top of the store's allowance (see allowUpload). */
export const ADMIN_UPLOAD_RESERVE = 200;

/** Whether this user is a site admin (SUPERADMIN_EMAILS), who may use ADMIN_UPLOAD_RESERVE. */
export function isUploadAdmin(user: { email?: string | null; emailVerifiedAt?: Date | null }): boolean {
  if (!user.email) return false;
  return isSuperAdmin({ email: user.email, emailVerifiedAt: user.emailVerifiedAt ?? null }, parseAdminEmails(env.SUPERADMIN_EMAILS));
}
const storeDayKey = (day: number) => `${STORE_KEY}${day}`;
const hourKey = (userId: string) => `media-upload:${userId}`;
const monthKey = (userId: string) => `media-upload-month:${userId}`;

export const TOO_MANY_UPLOADS = "That's a lot of uploads in an hour. Try again a little later.";
const within = (ms: number) => (ms <= DAY_MS ? "within a day" : `in about ${Math.ceil(ms / DAY_MS)} days`);
const userMonthFull = (ms: number) => `You've uploaded as many files as one person can in 30 days. You can upload again ${within(ms)}.`;
const storeMonthFull = (ms: number) =>
  `File storage has had all the uploads it allows in 30 days, for all workspaces together. You can upload again ${within(ms)}. Files already uploaded keep working.`;

/** Counts an upload in the store's last 30 days, or says when there's room again (counting nothing). */
async function countStoreUpload(limit: number): Promise<string | null> {
  const now = Date.now();
  const today = Math.floor(now / DAY_MS);
  const days = Array.from({ length: STORE_DAYS }, (_, i) => today - i);
  const rows = await db.rateLimit.findMany({ where: { key: { in: days.map(storeDayKey) } }, select: { key: true, count: true } });
  const counts = new Map(rows.map((r) => [r.key, r.count]));
  // perDay[i]: uploads started i days ago.
  const perDay = days.map((day) => counts.get(storeDayKey(day)) ?? 0);
  const used = perDay.reduce((a, b) => a + b, 0);
  if (used >= limit) {
    // Each new day the oldest day stops counting: the first day with room again.
    let left = used;
    let waitDays = 0;
    while (left >= limit && waitDays < STORE_DAYS) left -= perDay[STORE_DAYS - 1 - waitDays++]!;
    return storeMonthFull((today + waitDays) * DAY_MS - now);
  }
  const key = storeDayKey(today);
  await db.rateLimit.upsert({ where: { key }, create: { key, count: 1, resetAt: new Date((today + STORE_DAYS) * DAY_MS) }, update: { count: { increment: 1 } } });
  // The day's first upload: days that stopped counting are forgotten.
  if (!counts.has(key)) await db.rateLimit.deleteMany({ where: { key: { startsWith: STORE_KEY }, resetAt: { lte: new Date(now) } } });
  return null;
}

/**
 * Counts an upload that's about to start, against the person's own allowances first (an hour, then
 * 30 days) and then the whole store's, so attempts a person is refused never use up the store's.
 * Returns why it can't start, or null. A refused upload isn't counted, except toward the person's hour.
 */
export async function allowUpload(userId: string, allowances = uploadAllowances(), opts: { admin?: boolean } = {}): Promise<string | null> {
  if (!(await rateLimit(hourKey(userId), allowances.perHour, 3600))) return TOO_MANY_UPLOADS;
  // Site admins (SUPERADMIN_EMAILS) aren't held to a person's monthly share.
  if (!opts.admin && allowances.userPerMonth !== null && !(await rateLimit(monthKey(userId), allowances.userPerMonth, 30 * 24 * 3600))) {
    const counted = await db.rateLimit.findUnique({ where: { key: monthKey(userId) }, select: { resetAt: true } });
    return userMonthFull(counted ? counted.resetAt.getTime() - Date.now() : DAY_MS);
  }
  if (allowances.storePerMonth !== null) {
    // A reserve only site admins can use: where anyone can sign up and verify an email (staging's
    // outbox), a few throwaway accounts could otherwise use up the store's count and lock the
    // operator out for a month. It stays within the Hobby store's 2,000 with room for .ig/.fb copies.
    const full = await countStoreUpload(allowances.storePerMonth + (opts.admin ? ADMIN_UPLOAD_RESERVE : 0));
    if (full) {
      if (allowances.userPerMonth !== null) await uncount(monthKey(userId));
      return full;
    }
  }
  return null;
}

/** Takes one upload off a count, while its window lasts. */
async function uncount(key: string) {
  await db.rateLimit.updateMany({ where: { key, count: { gt: 0 }, resetAt: { gt: new Date() } }, data: { count: { decrement: 1 } } });
}

/**
 * An upload allowUpload counted, then turned away before any of it could be stored (no room for it,
 * or no upload link could be made): it no longer counts against the person's or the store's 30 days.
 * It still counts toward the person's hour, which limits attempts. Never throws.
 */
export async function uncountUpload(userId: string, allowances = uploadAllowances(), opts: { admin?: boolean } = {}): Promise<void> {
  const keys = [...(allowances.userPerMonth !== null && !opts.admin ? [monthKey(userId)] : []), ...(allowances.storePerMonth !== null ? [storeDayKey(Math.floor(Date.now() / DAY_MS))] : [])];
  await Promise.all(keys.map(uncount)).catch((err) => console.error("[storage] couldn't take back an upload's count", err instanceof Error ? err.message : err));
}
