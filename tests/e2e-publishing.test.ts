import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { encryptSecret } from "@/lib/crypto";
import { toJson } from "@/lib/json";
import { putObject } from "@/lib/media";
import { enqueue } from "@/lib/jobs/queue";
import { runDueJobs, runPlanDrafts } from "@/lib/jobs/runner";
import { payloadForNewTime, scheduleAt } from "@/lib/content-schedule";
import { publishToLinkedIn, type LiTimeLimits } from "@/lib/integrations/linkedin";
import { publishRouteFor } from "@/lib/integrations/adapters";
import { mediaPublishesDirectly } from "@/lib/platforms";
import type { LiPublishState } from "@/lib/integrations/linkedin-parse";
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

const png = Buffer.from("89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000a49444154789c6300010000050001", "hex");

/** A one-pixel PNG in the media library. */
async function pngAsset() {
  const id = crypto.randomUUID();
  const storagePath = await putObject(workspaceId, id, "png", png, "image/png");
  await db.mediaAsset.create({ data: { id, workspaceId, storagePath, fileName: `${id}.png`, mimeType: "image/png", sizeBytes: png.length, createdById: user.id } });
  return { id, storagePath };
}

/** The post's publish job runs again, as it does after its run was stopped (its lock expires and it's handed back). */
async function runAgain(contentId: string, when: Date) {
  await enqueue("publish_content", `publish:${contentId}:${when.toISOString()}`, { contentId, scheduledAt: when.toISOString() }, { runAt: new Date(Date.now() - 1000), rearm: true });
  await runDueJobs(20);
}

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

describe("LinkedIn posts with a video get a reminder, as the Accounts page says", () => {
  /** A (tiny, fake) MP4 in the media library. */
  async function videoAsset() {
    const id = crypto.randomUUID();
    const bytes = Buffer.from("0000001866747970697366d0000000006973666d69736f32", "hex");
    const storagePath = await putObject(workspaceId, id, "mp4", bytes, "video/mp4");
    await db.mediaAsset.create({ data: { id, workspaceId, storagePath, fileName: "clip.mp4", mimeType: "video/mp4", sizeBytes: bytes.length, createdById: user.id } });
    return id;
  }

  it("routes by the attached files too, for LinkedIn only", async () => {
    const account = await linkedInAccount();
    const video = { mimeType: "video/mp4" };
    const photo = { mimeType: "image/png" };
    expect(publishRouteFor(account, "post", []).mode).toBe("direct");
    expect(publishRouteFor(account, "carousel", [photo, photo]).mode).toBe("direct");
    expect(publishRouteFor(account, "post", [video])).toMatchObject({ mode: "reminder", reason: expect.stringMatching(/video[\s\S]*reminder/) });
    expect(publishRouteFor(account, "carousel", [photo, video]).mode).toBe("reminder");
    expect(publishRouteFor(account, "video", [video]).mode).toBe("reminder");
    expect(mediaPublishesDirectly("facebook", [video])).toBe(true);
    expect(mediaPublishesDirectly("instagram", [photo, video])).toBe(true);
  });

  it.each(["post", "carousel", "video"])("a %s with a video isn't sent and doesn't fail: its people are reminded once", async (format) => {
    const account = await linkedInAccount();
    const media = format === "carousel" ? [(await pngAsset()).id, await videoAsset()] : [await videoAsset()];
    const { item, when } = await approvedAndScheduled(account.id, `Video ${format} walkthrough`, { format, mediaAssetIds: toJson(media) });
    await makeDue(item.id);
    await runDueJobs(20);

    let after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id }, include: { publishAttempts: true } });
    expect(after).toMatchObject({ status: "scheduled", publishMode: "reminder", lastError: null, platformPostId: null });
    expect(JSON.parse(after.platformPayload)).toMatchObject({ reminderSentAt: expect.any(String), reason: expect.stringMatching(/reminder/) });
    expect(after.publishAttempts.map((a) => a.status)).toEqual(["reminder_sent"]);
    expect((await db.job.findFirstOrThrow({ where: { idempotencyKey: `publish:${item.id}:${when.toISOString()}` } })).status).toBe("succeeded");
    expect(await db.notification.count({ where: { workspaceId, type: "publish_reminder", link: `/app/studio/${item.id}` } })).toBeGreaterThan(0);
    // Nothing reached LinkedIn: no upload, no post.
    expect(fake.calls).toHaveLength(0);

    // The job running again doesn't remind twice.
    await runAgain(item.id, when);
    after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id }, include: { publishAttempts: true } });
    expect(after.publishAttempts).toHaveLength(1);
    expect(after.status).toBe("scheduled");
  });
});

describe("LinkedIn never gets the same post twice", () => {
  it("a post whose answer was lost after LinkedIn created it is never sent again: a person is asked to check", async () => {
    const account = await linkedInAccount();
    const { item, when } = await approvedAndScheduled(account.id, "Lost answer post");
    fake.failNext("posts", { status: 0, drop: "after" });
    await makeDue(item.id);
    await runDueJobs(20);

    let after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.status).toBe("failed");
    expect(after.lastError).toMatch(/may already be on the LinkedIn profile[\s\S]*before retrying/);
    expect((await db.job.findFirstOrThrow({ where: { idempotencyKey: `publish:${item.id}:${when.toISOString()}` } })).status).toBe("dead");
    expect(await db.notification.count({ where: { workspaceId, type: "publish_failed", body: { contains: "may already be on the LinkedIn profile" } } })).toBeGreaterThan(0);
    expect(postsFor("Lost answer post")).toHaveLength(1);

    // A run stopped while waiting for LinkedIn leaves the post "publishing" and runs its job again: that
    // run sends nothing either.
    await db.contentItem.update({ where: { id: item.id }, data: { status: "publishing", lastError: null } });
    await runAgain(item.id, when);
    after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.status).toBe("failed");
    expect(postsFor("Lost answer post")).toHaveLength(1);

    // The person retries without checking: LinkedIn refuses the duplicate, and RF Media links the post it has.
    fake.rejectDuplicates = true;
    await scheduleAt(actor(), item.id, new Date());
    await runDueJobs(20);
    after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.status).toBe("failed");
    expect(after.lastError).toContain(`https://www.linkedin.com/feed/update/${postsFor("Lost answer post")[0]!.id}/`);
    expect(postsFor("Lost answer post")).toHaveLength(1);
  });

  it("a gateway error (504) stops for a person, whose Retry sends the post once", async () => {
    const account = await linkedInAccount();
    const { item } = await approvedAndScheduled(account.id, "Gateway error post");
    fake.failNext("posts", { status: 504, body: { message: "Gateway Timeout" } });
    await makeDue(item.id);
    await runDueJobs(20);
    let after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.status).toBe("failed");
    expect(after.lastError).toMatch(/may already be on the LinkedIn profile/);
    expect(postsFor("Gateway error post")).toHaveLength(0);

    // The person checked the profile and the post isn't there. Retry schedules it for now and runs it.
    await scheduleAt(actor(), item.id, new Date());
    await runDueJobs(20);
    after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.status).toBe("published");
    expect(postsFor("Gateway error post")).toHaveLength(1);
  });

  it("when the job runner's write after LinkedIn's confirmation is lost, the next attempt records that post instead of posting again", async () => {
    const account = await linkedInAccount();
    const { item, when } = await approvedAndScheduled(account.id, "Confirmed then lost post");
    await makeDue(item.id);
    await runDueJobs(20);
    const published = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(published.status).toBe("published");

    // As if that write never happened (the run was stopped, or the database failed): still "publishing", with no ID.
    await db.contentItem.update({ where: { id: item.id }, data: { status: "publishing", platformPostId: null, publishedUrl: null, publishedAt: null } });
    await runAgain(item.id, when);
    const after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after).toMatchObject({ status: "published", platformPostId: published.platformPostId, publishedUrl: published.publishedUrl });
    expect(postsFor("Confirmed then lost post")).toHaveLength(1);
  });

  it("images uploaded before time runs out are saved, and the next attempt uses them again instead of uploading twice", async () => {
    const account = await linkedInAccount();
    const media = (await Promise.all([pngAsset(), pngAsset()])).map((a) => ({ storagePath: a.storagePath, mimeType: "image/png" }));
    const box: { state: LiPublishState | null } = { state: null };
    const saveState = async (s: LiPublishState | null) => {
      box.state = s && structuredClone(s);
    };
    fake.delays.upload = 200;
    const tight: LiTimeLimits = { publishMs: 1_000, readMs: 1_000, uploadMs: 1_000, postMs: 900 };
    await expect(publishToLinkedIn({ account, token: "li-access-token", contentId: "slow-images", text: "Slow images", media, state: null, saveState }, tight)).rejects.toMatchObject({
      kind: "server",
      retryable: true,
    });
    expect(fake.posts).toHaveLength(0);
    expect(fake.uploads).toHaveLength(2);
    expect(box.state).toMatchObject({ contentId: "slow-images", images: [expect.stringMatching(/^urn:li:image:/), expect.stringMatching(/^urn:li:image:/)] });
    expect(box.state?.sentAt).toBeUndefined();

    fake.delays.upload = 0;
    const r = await publishToLinkedIn({ account, token: "li-access-token", contentId: "slow-images", text: "Slow images", media, state: box.state, saveState });
    expect(r).toMatchObject({ kind: "published", recovered: false });
    expect(fake.uploads).toHaveLength(2); // nothing uploaded twice
    expect(fake.posts[0]!.body.content).toEqual({ multiImage: { images: box.state!.images.map((id) => ({ id })) } });
  });

  it("an image upload that fails keeps the others, and the next attempt uploads only what's missing", async () => {
    const account = await linkedInAccount();
    const media = (await Promise.all([pngAsset(), pngAsset()])).map((a) => ({ storagePath: a.storagePath, mimeType: "image/png" }));
    const box: { state: LiPublishState | null } = { state: null };
    const saveState = async (s: LiPublishState | null) => {
      box.state = s && structuredClone(s);
    };
    fake.failNext("upload", { status: 500, body: { message: "upload failed" } });
    await expect(publishToLinkedIn({ account, token: "li-access-token", contentId: "one-failed", text: "One image failed", media, state: null, saveState })).rejects.toMatchObject({ kind: "server", retryable: true });
    expect(fake.posts).toHaveLength(0);
    const saved = box.state!.images;
    expect(saved.filter(Boolean)).toHaveLength(1);
    expect(saved.filter((u) => u === null)).toHaveLength(1);

    const uploadsBefore = fake.uploads.length;
    await expect(publishToLinkedIn({ account, token: "li-access-token", contentId: "one-failed", text: "One image failed", media, state: box.state, saveState })).resolves.toMatchObject({ kind: "published" });
    expect(fake.uploads.length - uploadsBefore).toBe(1);
    const sent = (fake.posts[0]!.body.content as { multiImage: { images: { id: string }[] } }).multiImage.images.map((i) => i.id);
    expect(sent).toHaveLength(2);
    expect(sent).toContain(saved.find(Boolean));
  });

  it("an image upload slower than its limit is stopped in time, before anything is posted", async () => {
    const account = await linkedInAccount();
    const media = [{ storagePath: (await pngAsset()).storagePath, mimeType: "image/png" }];
    fake.delays.upload = 5_000;
    const limits: LiTimeLimits = { publishMs: 2_000, readMs: 1_000, uploadMs: 300, postMs: 500 };
    const started = Date.now();
    await expect(publishToLinkedIn({ account, token: "li-access-token", contentId: "slow-upload", text: "Slow upload", media, state: null, saveState: async () => {} }, limits)).rejects.toMatchObject({
      kind: "server",
      retryable: true,
      message: expect.stringMatching(/slow to accept an image/),
    });
    expect(Date.now() - started).toBeLessThan(2_000);
    expect(fake.posts).toHaveLength(0);
  });

  it("an image LinkedIn no longer has is uploaded again; the others are used as they are", async () => {
    const account = await linkedInAccount();
    const media = (await Promise.all([pngAsset(), pngAsset()])).map((a) => ({ storagePath: a.storagePath, mimeType: "image/png" }));
    const box: { state: LiPublishState | null } = { state: null };
    const saveState = async (s: LiPublishState | null) => {
      box.state = s && structuredClone(s);
    };
    // The first attempt uploads both, then runs out of time before posting.
    await expect(publishToLinkedIn({ account, token: "li-access-token", contentId: "forgotten", text: "Forgotten image", media, state: null, saveState }, { publishMs: 1_000, readMs: 1_000, uploadMs: 1_000, postMs: 5_000 })).rejects.toMatchObject({ retryable: true });
    const [first, second] = box.state!.images as string[];
    fake.forgottenImages.add(first!);
    await expect(publishToLinkedIn({ account, token: "li-access-token", contentId: "forgotten", text: "Forgotten image", media, state: box.state, saveState })).resolves.toMatchObject({ kind: "published" });
    expect(fake.uploads).toHaveLength(3);
    const sent = (fake.posts[0]!.body.content as { multiImage: { images: { id: string }[] } }).multiImage.images.map((i) => i.id);
    expect(sent[0]).not.toBe(first);
    expect(sent[1]).toBe(second);
  });

  it("a token that expired meanwhile doesn't hide that the post may be live", async () => {
    const account = await linkedInAccount();
    const { item, when } = await approvedAndScheduled(account.id, "Expired after sending");
    fake.failNext("posts", { status: 0, drop: "after" });
    await makeDue(item.id);
    await runDueJobs(20);
    expect(postsFor("Expired after sending")).toHaveLength(1);

    // As if the run had been stopped while waiting, and the token expired before the job ran again.
    await db.contentItem.update({ where: { id: item.id }, data: { status: "publishing", lastError: null } });
    await db.socialAccount.update({ where: { id: account.id }, data: { tokenExpiresAt: new Date(Date.now() - 1000) } });
    await runAgain(item.id, when);
    const after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.status).toBe("failed");
    expect(after.lastError).toMatch(/may already be on the LinkedIn profile/);
    expect(postsFor("Expired after sending")).toHaveLength(1);
  });

  it("a post sent back to approved mid-publish (its account was disconnected) shows the warning before it's sent again", async () => {
    const account = await linkedInAccount();
    const { item } = await approvedAndScheduled(account.id, "Disconnected mid-publish");
    fake.failNext("posts", { status: 504, body: { message: "Gateway Timeout" } });
    await makeDue(item.id);
    await runDueJobs(20);
    // Disconnecting moves posts that were scheduled or publishing back to approved.
    await db.contentItem.update({ where: { id: item.id }, data: { status: "approved", lastError: "Account disconnected — reschedule after reconnecting." } });

    // Publish now from approved isn't the go-ahead: the attempt stops and says the post may be live.
    await scheduleAt(actor(), item.id, new Date());
    await runDueJobs(20);
    let after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.status).toBe("failed");
    expect(after.lastError).toMatch(/may already be on the LinkedIn profile/);
    expect(postsFor("Disconnected mid-publish")).toHaveLength(0);

    // Having checked, the person retries the failed post: it's sent, once.
    await scheduleAt(actor(), item.id, new Date());
    await runDueJobs(20);
    after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.status).toBe("published");
    expect(postsFor("Disconnected mid-publish")).toHaveLength(1);
  });

  it("a post whose LinkedIn account was removed after it was sent says it may be live", async () => {
    const account = await linkedInAccount();
    const { item, when } = await approvedAndScheduled(account.id, "Account removed after sending");
    fake.failNext("posts", { status: 504, body: { message: "Gateway Timeout" } });
    await makeDue(item.id);
    await runDueJobs(20);
    await db.contentItem.update({ where: { id: item.id }, data: { status: "publishing", socialAccountId: null } });
    await runAgain(item.id, when);
    const after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.status).toBe("failed");
    expect(after.lastError).toMatch(/account was removed after RF Media sent the post/);
  });

  it("scheduling a failed post again lets an unconfirmed LinkedIn post go out, and keeps a confirmed one and other progress", () => {
    const sentAt = "2026-11-23T08:00:00.000Z";
    const payload = JSON.stringify({ reminderSentAt: sentAt, reason: "reminder", instagram: { creationId: "1" }, linkedin: { contentId: "c", fingerprint: "f", images: ["urn:li:image:1"], sentAt } });
    expect(payloadForNewTime(payload, true)).toEqual({ instagram: { creationId: "1" }, linkedin: { contentId: "c", fingerprint: "f", images: ["urn:li:image:1"] } });
    // Anything but a failed post (a move, or a post sent back to approved) isn't a retry: only the reminder goes.
    expect(payloadForNewTime(payload, false)).toEqual({ instagram: { creationId: "1" }, linkedin: { contentId: "c", fingerprint: "f", images: ["urn:li:image:1"], sentAt } });
    const confirmed = { linkedin: { contentId: "c", fingerprint: "f", images: [], sentAt, postUrn: "urn:li:share:1" } };
    expect(payloadForNewTime(JSON.stringify(confirmed), true)).toEqual(confirmed);
  });
});
