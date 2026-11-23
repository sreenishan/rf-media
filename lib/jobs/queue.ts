import "server-only";
import type { Job } from "@prisma/client";
import { db } from "@/lib/db";
import { parseJson, toJson } from "@/lib/json";

export type JobType = "publish_content" | "sync_account" | "deliver_webhook" | "generate_plan_post" | "automate_plan_post" | "render_plan_video" | "cleanup_media";

/** Exponential backoff: 1, 4, 16, 64 … minutes, capped at 6 hours. */
export function backoffMs(attempt: number) {
  return Math.min(60_000 * 4 ** Math.max(0, attempt - 1), 6 * 3600_000);
}

/**
 * Enqueue a job. `idempotencyKey` is unique: enqueuing the same logical job twice is a no-op
 * (with `rearm`, a finished job is queued again).
 */
export async function enqueue(
  type: JobType,
  idempotencyKey: string,
  payload: Record<string, unknown>,
  opts: { runAt?: Date; workspaceId?: string; maxAttempts?: number; rearm?: boolean } = {},
) {
  const existing = await db.job.findUnique({ where: { idempotencyKey } });
  if (existing) {
    // Re-arm finished jobs (e.g. a post rescheduled back to the same time). A re-armed publish job
    // doesn't start a second publish on its own: the runner only takes a post from "scheduled" to
    // "publishing" when it's scheduled for this job's exact time, and a post that is publishing
    // can't be rescheduled. A retry of a publish that was interrupted midway still relies on the
    // platform adapter's own checks against posting twice.
    if (opts.rearm && ["succeeded", "failed", "dead"].includes(existing.status)) {
      return db.job.update({
        where: { id: existing.id },
        data: { status: "queued", runAt: opts.runAt ?? new Date(), attempts: 0, lastError: null, lockedAt: null, lockedBy: null, payload: toJson(payload) },
      });
    }
    return existing;
  }
  return db.job.create({
    data: {
      type,
      idempotencyKey,
      payload: toJson(payload),
      runAt: opts.runAt ?? new Date(),
      workspaceId: opts.workspaceId,
      maxAttempts: opts.maxAttempts ?? 5,
    },
  });
}

const LOCK_TIMEOUT_MS = 10 * 60_000;

/** Job row the scheduler endpoint updates on every call (see app/api/jobs/run). Never queued. */
export const SCHEDULER_HEARTBEAT_KEY = "scheduler:heartbeat";

/**
 * Jobs still "running" long after they were locked were cut off: the request running them was
 * stopped or timed out, so failJob never ran. Those with attempts left are queued again. The rest
 * are locked to this worker and returned, for the runner to fail like any final failure; without
 * that, a job that is always cut off would be retried forever.
 */
export async function releaseStrandedJobs(workerId: string, now = new Date()) {
  const stranded = await db.job.findMany({ where: { status: "running", lockedAt: { lt: new Date(now.getTime() - LOCK_TIMEOUT_MS) } } });
  const spent: Job[] = [];
  for (const job of stranded) {
    const outOfAttempts = job.attempts >= job.maxAttempts;
    // Matching the lock that was read means only one worker acts on each job.
    const res = await db.job.updateMany({
      where: { id: job.id, status: "running", lockedAt: job.lockedAt },
      data: outOfAttempts ? { lockedAt: now, lockedBy: workerId } : { status: "queued", lockedAt: null, lockedBy: null },
    });
    if (outOfAttempts && res.count === 1) spent.push({ ...job, lockedAt: now, lockedBy: workerId });
  }
  return spent;
}

/**
 * Atomically claim due jobs. A job is only claimed if its row still matches the expected state.
 * Call startJob before running each one, and releaseStrandedJobs first so cut-off jobs come back.
 */
/** Which due jobs a worker may take: by type, and optionally only one workspace's (a user's own request). */
export type JobFilter = { types?: JobType[]; excludeTypes?: JobType[]; workspaceId?: string };

export async function claimDueJobs(workerId: string, limit = 10, filter: JobFilter = {}) {
  const now = new Date();
  const candidates = await db.job.findMany({
    where: {
      status: "queued",
      runAt: { lte: now },
      ...(filter.types ? { type: { in: filter.types } } : filter.excludeTypes ? { type: { notIn: filter.excludeTypes } } : {}),
      ...(filter.workspaceId ? { workspaceId: filter.workspaceId } : {}),
    },
    orderBy: { runAt: "asc" },
    take: limit,
  });
  const claimed: Job[] = [];
  for (const job of candidates) {
    const res = await db.job.updateMany({
      where: { id: job.id, status: "queued" },
      data: { status: "running", lockedAt: now, lockedBy: workerId },
    });
    if (res.count === 1) claimed.push({ ...job, status: "running", lockedAt: now, lockedBy: workerId });
  }
  return claimed;
}

/**
 * Marks a claimed job as started. Attempts are counted here, not when claiming, so a job that was
 * claimed but never started (its request was cut off while running an earlier one) keeps all its
 * attempts. The lock is renewed so it times out from now. False if the job is no longer this worker's.
 */
export async function startJob(id: string, workerId: string) {
  const res = await db.job.updateMany({
    where: { id, status: "running", lockedBy: workerId },
    data: { attempts: { increment: 1 }, lockedAt: new Date() },
  });
  return res.count === 1;
}

/** Puts claimed jobs that weren't started back in the queue, unchanged, for the next run. */
export async function releaseJobs(ids: string[], workerId: string) {
  if (!ids.length) return;
  await db.job.updateMany({ where: { id: { in: ids }, status: "running", lockedBy: workerId }, data: { status: "queued", lockedAt: null, lockedBy: null } });
}

export async function completeJob(id: string) {
  await db.job.update({ where: { id }, data: { status: "succeeded", lockedAt: null, lockedBy: null, lastError: null } });
}

const MAX_RETRY_AFTER_MS = 6 * 3600_000;

/**
 * Reads an HTTP Retry-After header: delay in seconds, or an HTTP date. Returns milliseconds to wait
 * (capped at 6 hours), or null when missing or unreadable.
 */
export function parseRetryAfter(value: string | null | undefined, now = Date.now()): number | null {
  if (!value) return null;
  const v = value.trim();
  if (/^\d+$/.test(v)) return Math.min(Number(v) * 1000, MAX_RETRY_AFTER_MS);
  const at = Date.parse(v);
  if (Number.isNaN(at)) return null;
  return Math.min(Math.max(0, at - now), MAX_RETRY_AFTER_MS);
}

/** Wait before the next attempt: the usual backoff, or longer if the platform asked us to wait. */
export function retryDelayMs(attempts: number, retryAfterMs?: number | null) {
  return Math.max(backoffMs(attempts), retryAfterMs ?? 0);
}

/** Records a failure; schedules a retry with backoff, or marks the job dead. Returns true if it will retry. */
export async function failJob(id: string, attempts: number, maxAttempts: number, error: string, retryable: boolean, retryAfterMs?: number | null) {
  const willRetry = retryable && attempts < maxAttempts;
  await db.job.update({
    where: { id },
    data: {
      status: willRetry ? "queued" : "dead",
      runAt: willRetry ? new Date(Date.now() + retryDelayMs(attempts, retryAfterMs)) : undefined,
      lockedAt: null,
      lockedBy: null,
      lastError: error.slice(0, 1000),
    },
  });
  return willRetry;
}

/**
 * Thrown by a job handler to try again later without using up an attempt (e.g. a provider rate limit,
 * or a platform still processing a video). `since`: when the waiting began (default: when the job was created).
 */
export class JobDeferred extends Error {
  constructor(message: string, public delayMs = 60_000, public since: Date | null = null) {
    super(message);
  }
}

/** Jobs stop being deferred after waiting this long, so a job never waits forever. */
export const MAX_DEFER_AGE_MS = 24 * 3600_000;

/**
 * `firstWait`, when given, is recorded in the payload as when the job first had to wait (the runner
 * measures the 24-hour limit from it). The payload is read again here, not taken from the claimed job:
 * a handler may have updated it during the run (media cleanup keeps its list of files left there).
 */
export async function deferJob(id: string, delayMs: number, reason: string, firstWait: Date | null = null) {
  let payload: string | undefined;
  if (firstWait) {
    const current = await db.job.findUnique({ where: { id }, select: { payload: true } });
    payload = toJson({ ...parseJson<Record<string, unknown>>(current?.payload, {}), deferredSince: firstWait.toISOString() });
  }
  await db.job.update({
    where: { id },
    data: { status: "queued", runAt: new Date(Date.now() + delayMs), attempts: { decrement: 1 }, lockedAt: null, lockedBy: null, lastError: reason.slice(0, 1000), ...(payload ? { payload } : {}) },
  });
}
