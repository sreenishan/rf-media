import "server-only";
import { db } from "@/lib/db";
import { toJson } from "@/lib/json";

export type JobType = "publish_content" | "sync_account" | "deliver_webhook" | "generate_plan_post" | "cleanup_media";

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
    // Re-arm finished jobs (e.g. a post rescheduled back to the same time). Duplicate publishing is
    // still impossible: the runner's state guard only publishes content that is "scheduled" for this exact time.
    if (opts.rearm && ["succeeded", "failed", "dead"].includes(existing.status)) {
      return db.job.update({
        where: { id: existing.id },
        data: { status: "queued", runAt: opts.runAt ?? new Date(), attempts: 0, lastError: null, lockedAt: null, lockedBy: null },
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

/** Atomically claim due jobs. A job is only claimed if its row still matches the expected state. */
export async function claimDueJobs(workerId: string, limit = 10, filter: { types?: JobType[]; excludeTypes?: JobType[] } = {}) {
  const now = new Date();
  // Release jobs whose worker died mid-run.
  await db.job.updateMany({
    where: { status: "running", lockedAt: { lt: new Date(now.getTime() - LOCK_TIMEOUT_MS) } },
    data: { status: "queued", lockedAt: null, lockedBy: null },
  });
  const candidates = await db.job.findMany({
    where: {
      status: "queued",
      runAt: { lte: now },
      ...(filter.types ? { type: { in: filter.types } } : filter.excludeTypes ? { type: { notIn: filter.excludeTypes } } : {}),
    },
    orderBy: { runAt: "asc" },
    take: limit,
  });
  const claimed = [];
  for (const job of candidates) {
    const res = await db.job.updateMany({
      where: { id: job.id, status: "queued" },
      data: { status: "running", lockedAt: now, lockedBy: workerId, attempts: { increment: 1 } },
    });
    if (res.count === 1) claimed.push({ ...job, attempts: job.attempts + 1 });
  }
  return claimed;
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

export async function deferJob(id: string, delayMs: number, reason: string) {
  await db.job.update({
    where: { id },
    data: { status: "queued", runAt: new Date(Date.now() + delayMs), attempts: { decrement: 1 }, lockedAt: null, lockedBy: null, lastError: reason.slice(0, 1000) },
  });
}
