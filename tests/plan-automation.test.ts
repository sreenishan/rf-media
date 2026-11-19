import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { stringList, toJson } from "@/lib/json";
import { getObject } from "@/lib/media";
import { automatePlanPost, automationJobKey, VIDEO_WAIT_BEFORE_MS } from "@/lib/plan-automation";
import { flaggedPhrases, removeUnsupported } from "@/lib/post-cleanup";

describe("removing what the AI couldn't confirm", () => {
  it("drops only the sentences that hold a placeholder or a flagged phrase", () => {
    const text = "We help teams automate. For a limited time, it's free! Results: [add metric]. Message us today.";
    expect(removeUnsupported(text, ["limited time"])).toBe("We help teams automate. Message us today.");
    expect(removeUnsupported("Line one.\n\n[add the details]\n\nLast line.", [])).toBe("Line one.\n\nLast line.");
  });

  it("reads the quoted phrase from a review flag", () => {
    expect(flaggedPhrases(["Check this discount or free offer: “Complimentary” wasn't in your brief.", "Mentions a client"])).toEqual(["Complimentary"]);
  });
});

describe("fully automatic plan posts", () => {
  let workspaceId: string;
  let userId: string;
  let accountId: string;
  let planId: string;

  beforeAll(async () => {
    const u = await db.user.create({ data: { email: `autoplan${Date.now()}@example.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
    userId = u.id;
    const ws = await db.workspace.create({ data: { name: "Auto Bakery", ownerUserId: u.id, automationMode: "automatic" } });
    workspaceId = ws.id;
    await db.workspaceMember.create({ data: { workspaceId, userId, role: "owner" } });
    await db.subscription.create({ data: { workspaceId, planId: "growth", status: "trialing", currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 14 * 86400_000) } });
    await db.brandProfile.create({ data: { workspaceId, businessName: "Bloom Bakery", productsServices: toJson(["Sourdough"]) } });
    accountId = (await db.socialAccount.create({ data: { workspaceId, platform: "linkedin", platformAccountId: `auto-${Date.now()}`, username: "bloom", displayName: "Bloom", isDemo: true } })).id;
    planId = (await db.contentPlan.create({ data: { workspaceId, createdById: userId, name: "Plan", startDate: "2026-12-01", days: 7, postsPerDay: 1, settings: toJson({ language: "English" }) } })).id;
  });

  const post = (data: Record<string, unknown> = {}) =>
    db.contentItem.create({
      data: { workspaceId, createdById: userId, socialAccountId: accountId, contentPlanId: planId, title: "Fresh sourdough", hook: "Fresh sourdough every morning.", caption: "Our sourdough is baked by hand.", format: "post", status: "draft", scheduledAt: new Date(Date.now() + 2 * 86400_000), ...data },
    });

  it("removes unconfirmed claims, makes a photo and schedules the post (no AI service here)", async () => {
    const item = await post({
      caption: "Our sourdough is baked by hand. For a limited time it's half price! Loved by [add customer name].",
      reviewFlags: toJson(["Check this stock or scarcity: “limited time” wasn't in your brief or brand profile. Remove it or confirm it's true."]),
    });
    expect(await automatePlanPost(item.id)).toBe("scheduled");
    const after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.caption).toBe("Our sourdough is baked by hand.");
    expect(stringList(after.reviewFlags)).toEqual([]);
    expect(after.status).toBe("scheduled");
    const [photoId] = stringList(after.mediaAssetIds);
    const photo = await db.mediaAsset.findUniqueOrThrow({ where: { id: photoId! } });
    expect(photo).toMatchObject({ mimeType: "image/jpeg", width: 1080, height: 1350, folder: "Designs" });
    const jpg = await getObject(photo.storagePath);
    expect(jpg.subarray(0, 3).toString("hex")).toBe("ffd8ff");
    expect(await db.contentActivity.findFirst({ where: { contentItemId: item.id, action: "edited" } })).toMatchObject({ note: expect.stringMatching(/Removed claims.*Made a photo/) });
  });

  it("lets a Reel wait for a video, then posts it as a photo shortly before its time", async () => {
    const due = new Date(Date.now() + 3 * 86400_000);
    const reel = await post({ format: "video", scheduledAt: due, script: "0-3s: hook" });
    expect(await automatePlanPost(reel.id)).toBe("waiting for a video");
    const job = await db.job.findUniqueOrThrow({ where: { idempotencyKey: automationJobKey(reel.id, "after-video-wait") } });
    expect(job.runAt.getTime()).toBe(due.getTime() - VIDEO_WAIT_BEFORE_MS);
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: reel.id } })).status).toBe("draft");

    expect(await automatePlanPost(reel.id, new Date(due.getTime() - VIDEO_WAIT_BEFORE_MS + 60_000))).toBe("scheduled");
    const after = await db.contentItem.findUniqueOrThrow({ where: { id: reel.id } });
    expect(after.format).toBe("post");
    expect(stringList(after.mediaAssetIds)).toHaveLength(1);
  });

  it("keeps a post's own video and doesn't touch posts outside fully automatic mode", async () => {
    const withMedia = await post({ mediaAssetIds: toJson(["00000000-0000-0000-0000-000000000001"]) });
    await db.workspace.update({ where: { id: workspaceId }, data: { automationMode: "approval" } });
    expect(await automatePlanPost(withMedia.id)).toBe("skipped: not in fully automatic mode");
    await db.workspace.update({ where: { id: workspaceId }, data: { automationMode: "automatic" } });
  });

  it("skips a post whose time has passed and tells the owner why (nothing waits for approval)", async () => {
    const late = await post({ scheduledAt: new Date(Date.now() - 3600_000) });
    expect(await automatePlanPost(late.id)).toBe("skipped");
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: late.id } })).status).toBe("cancelled");
    expect(await db.notification.findFirst({ where: { workspaceId, userId, type: "automation" }, orderBy: { createdAt: "desc" } })).toMatchObject({ body: "Its planned time has passed." });
  });
});

describe("when the automatic finish fails for good", () => {
  it("skips the post with the reason", async () => {
    const { onAutomationFailure } = await import("@/lib/plan-automation");
    const u = await db.user.create({ data: { email: `autofail${Date.now()}@example.test`, name: "Owner", passwordHash: "x" } });
    const ws = await db.workspace.create({ data: { name: "Fail WS", ownerUserId: u.id } });
    const item = await db.contentItem.create({ data: { workspaceId: ws.id, createdById: u.id, title: "T", caption: "C", status: "draft" } });
    await onAutomationFailure(item.id, "Storage is full.");
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: item.id } })).status).toBe("cancelled");
    expect((await db.contentActivity.findFirst({ where: { contentItemId: item.id } }))?.note).toMatch(/Storage is full/);
  });
});
