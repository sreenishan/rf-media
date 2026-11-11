import "server-only";
import { db } from "@/lib/db";
import { parseJson, toJson } from "@/lib/json";
import { enqueue, JobDeferred, type JobType } from "@/lib/jobs/queue";
import { removeObject, variantPath } from "@/lib/media";

/**
 * Deleting files from storage, and making sure it happens. Storage can refuse a delete for a while
 * (an outage, a rate limit, a paused store). A file the app no longer tracks would then sit in the
 * shared store for good, counting against its limit, where no screen shows it and nobody can remove
 * it. So whatever can't be deleted right away is left to a "cleanup_media" job, which the job runner
 * retries with backoff until storage takes it.
 *
 * The same job removes uploads that never finished. Each upload gets one when it starts
 * (lib/storage-quota), set to run after the upload can no longer be finished; it deletes the file
 * unless the file made it into the library.
 */
export type CleanupPayload = {
  paths: string[];
  /** Keep a path that a library file uses (an upload's own job, when the upload was finished after all). */
  ifUnreferenced?: boolean;
  /** An unfinished upload's size: it counts against the storage limits until the job has run. */
  sizeBytes?: number;
  /** Who started the upload: it also counts against their own limit for uploads on their way. */
  userId?: string;
};

export const CLEANUP_JOB: JobType = "cleanup_media";
/** With the queue's backoff (1, 4, 16, 64 minutes, then up to 6 hours apart), about 18 hours of tries. */
export const CLEANUP_MAX_ATTEMPTS = 8;
/** Paths per job, so each run of a job stays short. */
const PATHS_PER_JOB = 100;
const CONCURRENCY = 8;
/**
 * Delete time cleanup jobs may use per minute on one server: they start no new delete after that,
 * so a slow store never holds up the other jobs in a run (publishing among them), which has 60
 * seconds in all. The paths they didn't get to wait for the next run.
 */
const BUDGET_MS = 10_000;
const spent = { since: 0, ms: 0 };

/** What's left of this minute's delete time. */
function timeLeft(now = Date.now()) {
  if (now - spent.since >= 60_000 || now < spent.since) Object.assign(spent, { since: now, ms: 0 });
  return BUDGET_MS - spent.ms;
}

/** The key of an upload's own cleanup job (which is also the room held for the upload). */
export const uploadCleanupKey = (storagePath: string) => `upload-cleanup:${storagePath}`;

/** A library file's paths in storage: the file, and for photos the JPEG copies made for Instagram and Facebook, if any. */
export function storedFiles(asset: { storagePath: string; mimeType: string }): string[] {
  if (!asset.mimeType.startsWith("image/")) return [asset.storagePath];
  return [asset.storagePath, variantPath(asset.storagePath, "ig", "jpg"), variantPath(asset.storagePath, "fb", "jpg")];
}

export type RemoveResult = { failed: string[]; notTried: string[]; error: string | null };

/**
 * Deletes files a few at a time, starting no new delete once `budgetMs` has passed. Returns the paths
 * storage refused (with the first reason it gave) and the ones there was no time for.
 */
export async function removeFiles(paths: string[], budgetMs = BUDGET_MS): Promise<RemoveResult> {
  const started = Date.now();
  const result: RemoveResult = { failed: [], notTried: [], error: null };
  let next = 0;
  const worker = async () => {
    while (next < paths.length) {
      const path = paths[next++]!;
      if (Date.now() - started >= budgetMs) {
        result.notTried.push(path);
        continue;
      }
      try {
        await removeObject(path);
      } catch (err) {
        result.failed.push(path);
        result.error ??= err instanceof Error ? err.message : String(err);
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, paths.length) }, worker));
  return result;
}

export function enqueueCleanup(key: string, payload: CleanupPayload, opts: { runAt?: Date; workspaceId?: string } = {}) {
  return enqueue(CLEANUP_JOB, key, payload, { ...opts, maxAttempts: CLEANUP_MAX_ATTEMPTS });
}

/**
 * Jobs that delete a deleted workspace's files, up to 100 paths each, to create in the same
 * transaction as the deletion. Job rows have no foreign key to the workspace, so they outlive it.
 */
export function workspaceCleanupJobs(workspaceId: string, assets: { storagePath: string; mimeType: string }[]) {
  const paths = assets.flatMap(storedFiles);
  return Array.from({ length: Math.ceil(paths.length / PATHS_PER_JOB) }, (_, n) => ({
    type: CLEANUP_JOB,
    idempotencyKey: `workspace-cleanup:${workspaceId}:${n}`,
    workspaceId,
    payload: toJson({ paths: paths.slice(n * PATHS_PER_JOB, (n + 1) * PATHS_PER_JOB) } satisfies CleanupPayload),
    maxAttempts: CLEANUP_MAX_ATTEMPTS,
  }));
}

function readPayload(raw: string): CleanupPayload {
  const p = parseJson<Record<string, unknown>>(raw, {});
  const paths = Array.isArray(p.paths) ? [...new Set(p.paths.filter((x): x is string => typeof x === "string" && x.length > 0))] : [];
  return {
    paths,
    ...(p.ifUnreferenced === true && { ifUnreferenced: true }),
    ...(typeof p.sizeBytes === "number" && { sizeBytes: p.sizeBytes }),
    ...(typeof p.userId === "string" && { userId: p.userId }),
  };
}

const files = (n: number) => `${n} file${n === 1 ? "" : "s"}`;

/**
 * Runs a cleanup_media job. When storage refuses a delete it throws, so the runner tries again later
 * with backoff; when time ran out it asks to continue in the next run, without using up a try.
 * Either way the job keeps only the paths still left.
 */
export async function runMediaCleanup(job: { id: string; payload: string }): Promise<string> {
  const budget = timeLeft();
  if (budget <= 0) throw new JobDeferred("Other files were being deleted. Carrying on in the next run.");
  const payload = readPayload(job.payload);
  // An upload's own job keeps the file when the upload was finished after all.
  const inUse = new Set(
    payload.ifUnreferenced && payload.paths.length
      ? (await db.mediaAsset.findMany({ where: { storagePath: { in: payload.paths } }, select: { storagePath: true } })).map((a) => a.storagePath)
      : [],
  );
  const todo = payload.paths.filter((p) => !inUse.has(p));
  const started = Date.now();
  const { failed, notTried, error } = await removeFiles(todo, budget);
  spent.ms += Date.now() - started;
  const left = [...failed, ...notTried];
  if (left.length) {
    await db.job.update({ where: { id: job.id }, data: { payload: toJson({ ...payload, paths: left } satisfies CleanupPayload) } });
    if (failed.length) throw new Error(`Storage couldn't delete ${files(failed.length)}: ${error}`);
    throw new JobDeferred(`${files(left.length)} left to delete.`);
  }
  return `deleted ${files(todo.length)}${inUse.size ? `, kept ${files(inUse.size)} in use` : ""}`;
}
