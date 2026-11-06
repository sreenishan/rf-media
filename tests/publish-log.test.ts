import { beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { backoffMs, enqueue, parseRetryAfter, retryDelayMs } from "@/lib/jobs/queue";
import { runDueJobs } from "@/lib/jobs/runner";
import { attemptOutcome, minutesLate, parseLogFilter } from "@/lib/publish-log";

// The platform rate-limits every request in this file and asks us to wait 30 minutes.
vi.mock("@/lib/integrations/adapters", async (importOriginal) => {
  const real = await importOriginal<typeof import("@/lib/integrations/adapters")>();
  return {
    ...real,
    publishContent: vi.fn(async () => {
      throw new real.PublishError("LinkedIn rate limit reached. We'll retry later.", true, "linkedin_rate_limit", 30 * 60_000);
    }),
  };
});

describe("Retry-After", () => {
  const now = Date.parse("2026-11-06T10:00:00Z");
  it("reads seconds and HTTP dates, and caps long waits", () => {
    expect(parseRetryAfter("120", now)).toBe(120_000);
    expect(parseRetryAfter("Fri, 06 Nov 2026 10:05:00 GMT", now)).toBe(5 * 60_000);
    expect(parseRetryAfter("999999", now)).toBe(6 * 3600_000);
    expect(parseRetryAfter("Fri, 06 Nov 2026 09:00:00 GMT", now)).toBe(0);
    expect(parseRetryAfter("soon", now)).toBeNull();
    expect(parseRetryAfter(null, now)).toBeNull();
  });
  it("waits at least as long as the platform asked, never less than the normal backoff", () => {
    expect(retryDelayMs(1, 30 * 60_000)).toBe(30 * 60_000);
    expect(retryDelayMs(3, 60_000)).toBe(backoffMs(3));
    expect(retryDelayMs(2, null)).toBe(backoffMs(2));
  });
});

describe("publishing log labels", () => {
  const base = { error: null, retryAt: null, scheduledFor: null, createdAt: new Date() };
  it("labels each kind of attempt", () => {
    expect(attemptOutcome({ ...base, status: "succeeded", response: '{"simulated":false}' }).label).toBe("Published");
    expect(attemptOutcome({ ...base, status: "succeeded", response: '{"simulated":true}' }).label).toBe("Simulated (demo)");
    expect(attemptOutcome({ ...base, status: "reminder_sent", response: "{}" }).label).toBe("Reminder sent");
    expect(attemptOutcome({ ...base, status: "failed", response: "{}", retryAt: new Date() }).label).toBe("Failed · will retry");
    expect(attemptOutcome({ ...base, status: "failed", response: "{}" }).tone).toBe("danger");
  });
  it("flags attempts that ran late, and reads the filter", () => {
    const at = new Date("2026-11-06T10:00:00Z");
    expect(minutesLate({ scheduledFor: at, createdAt: new Date(at.getTime() + 10 * 60_000) })).toBe(10);
    expect(minutesLate({ scheduledFor: at, createdAt: new Date(at.getTime() + 60_000) })).toBeNull();
    expect(parseLogFilter("failed")).toBe("failed");
    expect(parseLogFilter("drop table")).toBe("all");
  });
});

describe("rate-limited publishing", () => {
  let workspaceId: string;
  let accountId: string;
  let userId: string;
  beforeAll(async () => {
    const user = await db.user.create({ data: { email: `ratelimit${Date.now()}@example.test`, name: "Tester", passwordHash: "x", emailVerifiedAt: new Date() } });
    userId = user.id;
    const ws = await db.workspace.create({ data: { name: "Rate WS", ownerUserId: user.id } });
    workspaceId = ws.id;
    const acc = await db.socialAccount.create({ data: { workspaceId, platform: "linkedin", platformAccountId: `rl-${Date.now()}`, username: "rl", displayName: "RL", isDemo: true } });
    accountId = acc.id;
  });

  it("waits as long as the platform asked and records the attempt with its scheduled and retry times", async () => {
    const when = new Date(Date.now() - 1000);
    const item = await db.contentItem.create({ data: { workspaceId, createdById: userId, socialAccountId: accountId, title: "Rate", caption: "Hi", format: "post", status: "scheduled", scheduledAt: when } });
    const key = `publish:${item.id}:${when.toISOString()}`;
    await enqueue("publish_content", key, { contentId: item.id, scheduledAt: when.toISOString() }, { workspaceId });
    const started = Date.now();
    await runDueJobs(20);

    const job = await db.job.findUniqueOrThrow({ where: { idempotencyKey: key } });
    expect(job.status).toBe("queued");
    expect(job.runAt.getTime()).toBeGreaterThanOrEqual(started + 30 * 60_000 - 1000);

    const attempt = await db.publishAttempt.findFirstOrThrow({ where: { contentItemId: item.id } });
    expect(attempt.status).toBe("failed");
    expect(attempt.scheduledFor?.toISOString()).toBe(when.toISOString());
    expect(attempt.retryAt!.getTime()).toBeGreaterThanOrEqual(started + 30 * 60_000 - 1000);
    const after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.status).toBe("publishing");
    expect(after.lastError).toMatch(/Retrying automatically in about 30 minutes/);
  });

  it("refuses to publish a scheduled post that still has an unfilled placeholder, without retrying", async () => {
    const when = new Date(Date.now() - 1000);
    const item = await db.contentItem.create({ data: { workspaceId, createdById: userId, socialAccountId: accountId, title: "Old", caption: "Our [add the price] offer is here.", format: "post", status: "scheduled", scheduledAt: when } });
    const key = `publish:${item.id}:${when.toISOString()}`;
    await enqueue("publish_content", key, { contentId: item.id, scheduledAt: when.toISOString() }, { workspaceId });
    await runDueJobs(20);
    const after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.status).toBe("failed");
    expect(after.lastError).toMatch(/\[add the price\]/);
    expect((await db.job.findUniqueOrThrow({ where: { idempotencyKey: key } })).status).toBe("dead");
    expect(await db.publishAttempt.count({ where: { contentItemId: item.id, status: "succeeded" } })).toBe(0);
  });
});
