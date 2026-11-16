import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { encryptSecret } from "@/lib/crypto";
import { toJson } from "@/lib/json";
import { putObject } from "@/lib/media";
import { enqueue } from "@/lib/jobs/queue";
import { runDueJobs, runPlanDrafts } from "@/lib/jobs/runner";
import { scheduleAt } from "@/lib/content-schedule";
import { createPlanFromInput } from "@/lib/content-plan-create";
import { addDays } from "@/lib/content-plan";
import { dayKey } from "@/lib/time";
import { FakeLinkedIn } from "./helpers/fake-linkedin";

/**
 * End-to-end publishing against a fake LinkedIn API: the real scheduler, adapter, HTTP client,
 * token handling and database, with only LinkedIn itself replaced. Publishing is switched on for
 * LinkedIn in the test environment (vitest.config.ts), so nothing here is simulated by the app.
 */
let workspaceId: string;
let user: { id: string; emailVerifiedAt: Date | null };
let fake: FakeLinkedIn;

beforeAll(async () => {
  const u = await db.user.create({ data: { email: `e2e${Date.now()}@example.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
  user = { id: u.id, emailVerifiedAt: u.emailVerifiedAt };
  // Approval is required, as in the brief's default mode.
  const ws = await db.workspace.create({ data: { name: "E2E Bakery", ownerUserId: u.id, requireApproval: true } });
  workspaceId = ws.id;
  await db.workspaceMember.create({ data: { workspaceId, userId: u.id, role: "owner" } });
  await db.subscription.create({ data: { workspaceId, planId: "growth", status: "trialing", currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 14 * 86400_000) } });
  await db.brandProfile.create({ data: { workspaceId, businessName: "E2E Bakery", productsServices: toJson(["Sourdough", "Birthday cakes"]) } });
  // The drafting queue is shared across the test database: start from an empty one.
  await db.job.deleteMany({ where: { type: "generate_plan_post", status: { in: ["queued", "running"] } } });
});

beforeEach(() => {
  fake = new FakeLinkedIn().install();
});
afterEach(() => vi.unstubAllGlobals());

let n = 0;
async function linkedInAccount(opts: { expiresAt?: Date | null; refresh?: string } = {}) {
  n++;
  return db.socialAccount.create({
    data: {
      workspaceId,
      platform: "linkedin",
      platformAccountId: `member-${Date.now()}-${n}`,
      username: "baker@example.test",
      displayName: `E2E Baker ${n}`,
      accountType: "member",
      isDemo: false,
      connectionStatus: "connected",
      grantedScopes: toJson(["openid", "profile", "email", "w_member_social"]),
      encryptedAccessToken: encryptSecret("li-access-token"),
      encryptedRefreshToken: opts.refresh ? encryptSecret(opts.refresh) : null,
      tokenExpiresAt: opts.expiresAt === undefined ? new Date(Date.now() + 50 * 86400_000) : opts.expiresAt,
    },
  });
}

const actor = () => ({ user, workspace: { id: workspaceId, requireApproval: true } });

/** An approved post scheduled the normal way (all checks), for the given account. */
async function approvedAndScheduled(accountId: string, caption: string, extra: Record<string, unknown> = {}) {
  const when = new Date(Date.now() + 3600_000);
  const item = await db.contentItem.create({
    data: { workspaceId, createdById: user.id, socialAccountId: accountId, title: caption.slice(0, 30), caption, format: "post", status: "approved", approvedAt: new Date(), approvedById: user.id, ...extra },
  });
  await scheduleAt(actor(), item.id, when);
  return { item, when };
}

/** The clock reaches the scheduled time: make the post's publish job due. */
async function makeDue(contentId: string) {
  await db.job.updateMany({ where: { type: "publish_content", idempotencyKey: { startsWith: `publish:${contentId}:` }, status: "queued" }, data: { runAt: new Date(Date.now() - 1000) } });
}

const postsFor = (text: string) => fake.posts.filter((p) => String(p.body.commentary).includes(text));

describe("end to end: plan → approval → schedule → scheduler → LinkedIn", () => {
  it("publishes a 7-day plan once each, records LinkedIn's confirmation and links", async () => {
    const account = await linkedInAccount();
    const tomorrow = addDays(dayKey(new Date(), "Asia/Kolkata"), 1);
    const { planId, posts } = await createPlanFromInput({ id: workspaceId, timezone: "Asia/Kolkata" }, user.id, {
      name: "E2E week",
      accountIds: [account.id],
      days: 7,
      startDate: tomorrow,
      postsPerDay: 1,
      categories: ["tip", "spotlight", "faq"],
      goal: "engagement",
      tone: "friendly",
      language: "English",
      format: "auto",
      videos: false,
      length: "short",
      hashtags: "few",
      cta: "",
      times: ["10:00"],
      notes: "",
      campaignId: null,
    });
    expect(posts).toBe(7);

    // 1. Drafts are written in the background (offline AI in tests).
    await runPlanDrafts({ budgetMs: 20_000, concurrency: 3 });
    const drafts = await db.contentItem.findMany({ where: { contentPlanId: planId }, orderBy: { scheduledAt: "asc" } });
    expect(drafts.every((d) => d.status === "draft")).toBe(true);

    // Drafts with [placeholders] can't be scheduled, even when approved.
    await db.contentItem.update({ where: { id: drafts[0]!.id }, data: { status: "approved", approvedAt: new Date() } });
    await expect(scheduleAt(actor(), drafts[0]!.id, drafts[0]!.scheduledAt!)).rejects.toThrow(/placeholder/i);

    // 2. A person fills in the real details, 3. submits, 4. an approver approves.
    for (const [i, d] of drafts.entries()) {
      await db.contentItem.update({
        where: { id: d.id },
        data: { hook: `Fresh from E2E Bakery, day ${i + 1}`, caption: `Our sourdough is baked every morning. Post ${i + 1} of the week.`, cta: "Order on WhatsApp", hashtags: toJson(["sourdough"]), reviewFlags: "[]", status: "review" },
      });
      // Scheduling before approval is refused in this workspace.
      if (i === 0) await expect(scheduleAt(actor(), d.id, d.scheduledAt!)).rejects.toThrow(/approval/i);
      await db.contentItem.update({ where: { id: d.id }, data: { status: "approved", approvedAt: new Date(), approvedById: user.id } });
    }

    // 5. Schedule every post at its planned time (the "Schedule 7" button does this with the same checks).
    for (const d of drafts) await scheduleAt(actor(), d.id, d.scheduledAt!);
    expect(await db.contentItem.count({ where: { contentPlanId: planId, status: "scheduled" } })).toBe(7);
    expect(fake.posts).toHaveLength(0); // nothing is sent before its time

    // 6. The scheduler runs when the time comes (twice, as overlapping cron calls would).
    for (const d of drafts) await makeDue(d.id);
    await Promise.all([runDueJobs(20), runDueJobs(20)]);

    const after = await db.contentItem.findMany({ where: { contentPlanId: planId }, include: { publishAttempts: true } });
    expect(fake.posts).toHaveLength(7);
    for (const item of after) {
      expect(item.status).toBe("published");
      expect(item.platformPostId).toMatch(/^urn:li:share:\d+$/);
      expect(item.publishedUrl).toBe(`https://www.linkedin.com/feed/update/${item.platformPostId}/`);
      expect(item.publishAttempts).toHaveLength(1);
      expect(item.publishAttempts[0]).toMatchObject({ status: "succeeded", url: item.publishedUrl });
      expect(item.publishAttempts[0]!.scheduledFor?.toISOString()).toBe(item.scheduledAt!.toISOString());
    }
    // What LinkedIn received is the composed post: hook, caption, CTA and hashtags, from this member.
    const sent = fake.posts[0]!.body;
    expect(sent).toMatchObject({ author: `urn:li:person:${account.platformAccountId}`, lifecycleState: "PUBLISHED", visibility: "PUBLIC" });
    expect(String(sent.commentary)).toMatch(/Fresh from E2E Bakery[\s\S]*Order on WhatsApp[\s\S]*#sourdough/);
    expect(fake.calls.every((c) => c.auth === "Bearer li-access-token")).toBe(true);
    expect(await db.contentActivity.count({ where: { contentItemId: { in: after.map((a) => a.id) }, action: "published", note: "Confirmed by LinkedIn." } })).toBe(7);
  });
});

describe("failure cases", () => {
  it("never posts twice: concurrent runs and a re-armed job send one post", async () => {
    const account = await linkedInAccount();
    const { item, when } = await approvedAndScheduled(account.id, "Duplicate guard check");
    await makeDue(item.id);
    await Promise.all([runDueJobs(20), runDueJobs(20), runDueJobs(20)]);
    await enqueue("publish_content", `publish:${item.id}:${when.toISOString()}`, { contentId: item.id, scheduledAt: when.toISOString() }, { runAt: new Date(Date.now() - 1000), rearm: true });
    await runDueJobs(20);
    expect(postsFor("Duplicate guard check")).toHaveLength(1);
    expect(await db.publishAttempt.count({ where: { contentItemId: item.id } })).toBe(1);
  });

  it("waits as long as LinkedIn asks after a 429, then publishes on the next attempt", async () => {
    const account = await linkedInAccount();
    const { item } = await approvedAndScheduled(account.id, "Rate limited post");
    fake.failNext("posts", { status: 429, body: { message: "Too many requests" }, headers: { "retry-after": "120" } });
    await makeDue(item.id);
    const started = Date.now();
    await runDueJobs(20);

    const job = await db.job.findFirstOrThrow({ where: { idempotencyKey: { startsWith: `publish:${item.id}:` } } });
    expect(job.status).toBe("queued");
    expect(job.runAt.getTime()).toBeGreaterThanOrEqual(started + 120_000 - 1000); // not the usual 1-minute backoff
    let after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.lastError).toMatch(/rate limit[\s\S]*Retrying automatically in about 2 minutes/i);

    await makeDue(item.id);
    await runDueJobs(20);
    after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.status).toBe("published");
    const attempts = await db.publishAttempt.findMany({ where: { contentItemId: item.id }, orderBy: { attemptNumber: "asc" } });
    expect(attempts.map((a) => [a.attemptNumber, a.status])).toEqual([[1, "failed"], [2, "succeeded"]]);
    expect(attempts[0]!.retryAt).not.toBeNull();
    expect(postsFor("Rate limited post")).toHaveLength(1);
  });

  it("retries after LinkedIn is temporarily down, then publishes", async () => {
    const account = await linkedInAccount();
    const { item } = await approvedAndScheduled(account.id, "Server error post");
    fake.failNext("posts", { status: 503, body: { message: "unavailable" } });
    await makeDue(item.id);
    await runDueJobs(20);
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: item.id } })).status).not.toBe("published");
    await makeDue(item.id);
    await runDueJobs(20);
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: item.id } })).status).toBe("published");
    expect(postsFor("Server error post")).toHaveLength(1);
  });

  it("stops with a clear reason when access has expired, marks the account and sends nothing", async () => {
    const account = await linkedInAccount();
    const { item } = await approvedAndScheduled(account.id, "Expired token post");
    // Access lapses after scheduling, with no refresh token (LinkedIn's default).
    await db.socialAccount.update({ where: { id: account.id }, data: { tokenExpiresAt: new Date(Date.now() - 1000) } });
    await makeDue(item.id);
    await runDueJobs(20);
    const after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.status).toBe("failed");
    expect(after.lastError).toMatch(/expired/i);
    expect((await db.socialAccount.findUniqueOrThrow({ where: { id: account.id } })).connectionStatus).toBe("expired");
    expect((await db.job.findFirstOrThrow({ where: { idempotencyKey: { startsWith: `publish:${item.id}:` } } })).status).toBe("dead");
    expect(postsFor("Expired token post")).toHaveLength(0);
    expect(await db.notification.count({ where: { workspaceId, type: "publish_failed" } })).toBeGreaterThan(0);
  });

  it("refreshes an expiring token and publishes with the new one", async () => {
    const account = await linkedInAccount({ expiresAt: new Date(Date.now() + 60_000), refresh: "li-refresh-token" });
    const { item } = await approvedAndScheduled(account.id, "Refreshed token post");
    await makeDue(item.id);
    await runDueJobs(20);
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: item.id } })).status).toBe("published");
    const post = fake.calls.find((c) => c.url.endsWith("/rest/posts"));
    expect(post?.auth).toBe("Bearer refreshed-token");
    expect(fake.calls.some((c) => c.url.includes("/oauth/v2/accessToken"))).toBe(true);
  });

  it("uploads the image first, then posts with it attached", async () => {
    const account = await linkedInAccount();
    const assetId = crypto.randomUUID();
    const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6300010000050001", "hex");
    const storagePath = await putObject(workspaceId, assetId, "png", png, "image/png");
    await db.mediaAsset.create({ data: { id: assetId, workspaceId, storagePath, fileName: "loaf.png", mimeType: "image/png", sizeBytes: png.length, createdById: user.id } });
    const { item } = await approvedAndScheduled(account.id, "Image post", { mediaAssetIds: toJson([assetId]), altText: "A sourdough loaf" });
    await makeDue(item.id);
    await runDueJobs(20);

    expect((await db.contentItem.findUniqueOrThrow({ where: { id: item.id } })).status).toBe("published");
    expect(fake.uploads).toHaveLength(1);
    expect(fake.uploads[0]).toMatchObject({ bytes: png.length, contentType: "image/png" });
    const [post] = postsFor("Image post");
    const imageUrn = fake.uploads[0]!.url.split("/").pop();
    expect(post!.body.content).toEqual({ media: { id: imageUrn, altText: "A sourdough loaf" } });
  });
});
