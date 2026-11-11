import "server-only";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { parseJson } from "@/lib/json";
import { CLEANUP_JOB, enqueueCleanup, uploadCleanupKey } from "@/lib/media-cleanup";

/**
 * Limits on stored files, so one workspace, or a pile of uploads nobody finished, can't fill the
 * store that every workspace shares. A Vercel Blob store on the Hobby plan holds 1 GB, and past that
 * Vercel pauses it for everyone: no file loads, and Instagram can't fetch any post's photos or videos.
 *
 * Space used = the library's files (MediaAsset.sizeBytes) + uploads on their way. An upload holds its
 * size from the moment it's let in, before its link exists, until it's in the library or its cleanup
 * job has run. Holding first and checking after means uploads started at the same moment each see
 * the others' holds, so together they can't get past a limit. The hold is the upload's cleanup job
 * (lib/media-cleanup), so nothing else needs storing.
 */
const MB = 1024 * 1024;

export type StorageLimits = { workspaceBytes: number | null; totalBytes: number | null };
type LimitSettings = Pick<typeof env, "STORAGE_DRIVER" | "STORAGE_WORKSPACE_LIMIT_MB" | "STORAGE_TOTAL_LIMIT_MB">;

/** STORAGE_WORKSPACE_LIMIT_MB (500 by default), and STORAGE_TOTAL_LIMIT_MB (900 by default on Vercel Blob). 0 = no limit. */
export function storageLimits(settings: LimitSettings = env): StorageLimits {
  const workspaceMb = settings.STORAGE_WORKSPACE_LIMIT_MB ?? 500;
  const totalMb = settings.STORAGE_TOTAL_LIMIT_MB ?? (settings.STORAGE_DRIVER === "vercel-blob" ? 900 : 0);
  return { workspaceBytes: workspaceMb ? workspaceMb * MB : null, totalBytes: totalMb ? totalMb * MB : null };
}

/** Space used by one workspace, or by all of them: files in the library, and uploads still on their way. */
export async function storageUsed(workspaceId?: string): Promise<{ stored: number; pending: number }> {
  const scope = workspaceId ? { workspaceId } : {};
  const [library, holds] = await Promise.all([
    db.mediaAsset.aggregate({ where: scope, _sum: { sizeBytes: true } }),
    db.job.findMany({ where: { ...scope, type: CLEANUP_JOB, status: { in: ["queued", "running"] } }, select: { payload: true } }),
  ]);
  let pending = 0;
  for (const hold of holds) {
    const p = parseJson<{ ifUnreferenced?: unknown; sizeBytes?: unknown }>(hold.payload, {});
    if (p.ifUnreferenced === true && typeof p.sizeBytes === "number" && p.sizeBytes > 0) pending += p.sizeBytes;
  }
  return { stored: library._sum.sizeBytes ?? 0, pending };
}

const DELETE_FILES = "Delete files you no longer need in Photos & videos";
export const STORE_FULL = `File storage is full right now. ${DELETE_FILES}, or try again later.`;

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
  const unfinished = pendingBefore > 0 ? " Uploads that didn't finish free their space within about an hour." : "";
  return `${what} ${DELETE_FILES}, then try again.${unfinished}`;
}

/** Why there's no room for an upload whose hold is already counted, or null when it fits. */
async function roomProblem(workspaceId: string, sizeBytes: number, limits: StorageLimits): Promise<string | null> {
  const [mine, all] = await Promise.all([
    limits.workspaceBytes !== null ? storageUsed(workspaceId) : null,
    limits.totalBytes !== null ? storageUsed() : null,
  ]);
  if (mine && limits.workspaceBytes !== null && mine.stored + mine.pending > limits.workspaceBytes) {
    return workspaceFull(limits.workspaceBytes, mine.stored + mine.pending - sizeBytes, mine.pending - sizeBytes);
  }
  if (all && limits.totalBytes !== null && all.stored + all.pending > limits.totalBytes) return STORE_FULL;
  return null;
}

export type UploadHold = {
  workspaceId: string;
  storagePath: string;
  sizeBytes: number;
  /** When the file is deleted if it never made it into the library (the upload can't be finished after this). */
  deleteUnfinishedAt: Date;
};

/**
 * Lets an upload in when both limits have room for it, and holds that room until the upload is
 * finished (uploadFinished) or cleaned up. Returns the message to show when there isn't room; nothing
 * is held then.
 */
export async function reserveUpload(upload: UploadHold, limits = storageLimits()): Promise<string | null> {
  const { workspaceId, storagePath, sizeBytes } = upload;
  await enqueueCleanup(uploadCleanupKey(storagePath), { paths: [storagePath], ifUnreferenced: true, sizeBytes }, { runAt: upload.deleteUnfinishedAt, workspaceId });
  let problem: string | null;
  try {
    problem = await roomProblem(workspaceId, sizeBytes, limits);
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
