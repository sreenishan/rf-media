import { beforeAll, describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { stringList, toJson } from "@/lib/json";
import { getObject } from "@/lib/media";
import { AUTO_STYLES, autoStyle, automatePlanPost, automationJobKey, onVideoFailure, renderPlanVideo } from "@/lib/plan-automation";
import type { Design } from "@/lib/design/types";
import { flaggedPhrases, removeUnsupported } from "@/lib/post-cleanup";
import { formatWithZone } from "@/lib/time";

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

describe("design styles for automatic posts", () => {
  it("rotates through every style, never the same one twice in a row on an account", () => {
    const styles = Array.from({ length: AUTO_STYLES.length * 2 }, (_, i) => autoStyle("acc-1", i));
    expect(new Set(styles.slice(0, AUTO_STYLES.length)).size).toBe(AUTO_STYLES.length);
    for (let i = 1; i < styles.length; i++) expect(styles[i]).not.toBe(styles[i - 1]);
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

  it("makes a Reel's video on the server, then schedules it", async () => {
    const reel = await post({ format: "video", script: "0-3s: hook", caption: "Our sourdough is baked by hand. Real butter only." });
    expect(await automatePlanPost(reel.id)).toBe("making a video");
    const job = await db.job.findUniqueOrThrow({ where: { idempotencyKey: automationJobKey(reel.id, "video") } });
    expect(job.type).toBe("render_plan_video");
    const { design } = JSON.parse(job.payload) as { design: Design };
    expect(design).toMatchObject({ mode: "video", size: "story" });
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: reel.id } })).status).toBe("draft");

    expect(await renderPlanVideo(reel.id, design)).toBe("scheduled");
    const after = await db.contentItem.findUniqueOrThrow({ where: { id: reel.id } });
    expect(after.format).toBe("video");
    const [videoId] = stringList(after.mediaAssetIds);
    const video = await db.mediaAsset.findUniqueOrThrow({ where: { id: videoId! } });
    expect(video).toMatchObject({ mimeType: "video/mp4", width: 720, height: 1280, folder: "Designs" });
    expect(video.durationSeconds).toBeGreaterThanOrEqual(3);
    expect((await getObject(video.storagePath)).subarray(4, 8).toString()).toBe("ftyp");
    await db.job.delete({ where: { id: job.id } });
  }, 60_000);

  it("gives an account's posts on neighbouring days different styles", async () => {
    const own = (await db.socialAccount.create({ data: { workspaceId, platform: "instagram", platformAccountId: `style-${Date.now()}`, username: "style", displayName: "Style", isDemo: true } })).id;
    const day = 86_400_000;
    const a = await post({ socialAccountId: own, format: "reel", scheduledAt: new Date(Date.now() + 5 * day) });
    const b = await post({ socialAccountId: own, format: "reel", scheduledAt: new Date(Date.now() + 6 * day) });
    expect(await automatePlanPost(a.id)).toBe("making a video");
    expect(await automatePlanPost(b.id)).toBe("making a video");
    const styleOf = async (id: string) => (JSON.parse((await db.job.findUniqueOrThrow({ where: { idempotencyKey: automationJobKey(id, "video") } })).payload) as { design: Design }).design.style;
    expect(await styleOf(a.id)).not.toBe(await styleOf(b.id));
    await db.job.deleteMany({ where: { idempotencyKey: { in: [automationJobKey(a.id, "video"), automationJobKey(b.id, "video")] } } });
  });

  it("posts a Reel as a photo when its video can't be made", async () => {
    const reel = await post({ format: "reel" });
    await onVideoFailure(reel.id, "ffmpeg is missing");
    expect((await db.contentItem.findUniqueOrThrow({ where: { id: reel.id } })).format).toBe("post");
    expect(await db.job.findUnique({ where: { idempotencyKey: automationJobKey(reel.id, "photo-instead") } })).not.toBeNull();
    expect(await automatePlanPost(reel.id)).toBe("scheduled");
    await db.job.deleteMany({ where: { idempotencyKey: automationJobKey(reel.id, "photo-instead") } });
  });

  it("keeps a post's own video and doesn't touch posts outside fully automatic mode", async () => {
    const withMedia = await post({ mediaAssetIds: toJson(["00000000-0000-0000-0000-000000000001"]) });
    await db.workspace.update({ where: { id: workspaceId }, data: { automationMode: "approval" } });
    expect(await automatePlanPost(withMedia.id)).toBe("skipped: not in fully automatic mode");
    await db.workspace.update({ where: { id: workspaceId }, data: { automationMode: "automatic" } });
  });

  it("moves a post whose time has passed to the same time on the next free day", async () => {
    const own = (await db.socialAccount.create({ data: { workspaceId, platform: "linkedin", platformAccountId: `late-${Date.now()}`, username: "late", displayName: "Late", isDemo: true } })).id;
    const planned = new Date(Date.now() - 3600_000);
    const late = await post({ scheduledAt: planned, socialAccountId: own });
    // Another post on this account a day later takes that slot, so it goes the day after.
    const busy = await post({ scheduledAt: new Date(planned.getTime() + 86_400_000 + 3600_000), socialAccountId: own });
    await db.contentItem.update({ where: { id: busy.id }, data: { status: "scheduled" } });
    expect(await automatePlanPost(late.id)).toBe("scheduled");
    const after = await db.contentItem.findUniqueOrThrow({ where: { id: late.id } });
    expect(after.status).toBe("scheduled");
    expect(after.scheduledAt!.getTime()).toBe(planned.getTime() + 2 * 86_400_000);
    expect(await db.contentActivity.findFirst({ where: { contentItemId: late.id, note: { contains: "planned time had passed" } } })).not.toBeNull();
  });

  it("never takes a slot another post is planned for, and moves an on-time post off a taken slot", async () => {
    const own = (await db.socialAccount.create({ data: { workspaceId, platform: "linkedin", platformAccountId: `slot-${Date.now()}`, username: "slot", displayName: "Slot", isDemo: true } })).id;
    const { nextFreeTime } = await import("@/lib/plan-automation");
    const planned = new Date(Date.now() - 3600_000);
    // A draft waiting for tomorrow's slot: the late post goes the day after.
    const waiting = await post({ socialAccountId: own, scheduledAt: new Date(planned.getTime() + 86_400_000) });
    const late = await post({ socialAccountId: own, scheduledAt: planned });
    // India has no clock changes, so here a day is always 24 hours.
    expect((await nextFreeTime(own, late.id, planned, "Asia/Kolkata"))!.getTime()).toBe(planned.getTime() + 2 * 86_400_000);
    // Something already scheduled at the waiting draft's time: it moves a day on.
    await post({ socialAccountId: own, status: "scheduled", scheduledAt: waiting.scheduledAt });
    expect((await nextFreeTime(own, waiting.id, waiting.scheduledAt, "Asia/Kolkata"))!.getTime()).toBe(waiting.scheduledAt!.getTime() + 86_400_000);
  });

  it("keeps a planned time that is still ahead", async () => {
    const item = await post({ scheduledAt: new Date(Date.now() + 86_400_000) });
    const { nextFreeTime } = await import("@/lib/plan-automation");
    expect(await nextFreeTime(accountId, item.id, item.scheduledAt, "Asia/Kolkata")).toEqual(item.scheduledAt);
  });

  const freshAccount = async (timezone: string | null = null) =>
    (await db.socialAccount.create({ data: { workspaceId, platform: "linkedin", platformAccountId: `dst-${Date.now()}-${Math.random()}`, username: "dst", displayName: "DST", isDemo: true, timezone } })).id;

  it("moves a post to the same local time the next day across a clock change (London and New York, autumn and spring)", async () => {
    const { nextFreeTime } = await import("@/lib/plan-automation");
    const cases = [
      // Sat 24 Oct 2026 10:00 BST, missed: Sun 25 Oct 10:00 GMT (24 hours later would be 9:00 am).
      { zone: "Europe/London", planned: "2026-10-24T09:00:00Z", now: "2026-10-24T10:00:00Z", expected: "2026-10-25T10:00:00.000Z" },
      // Sat 31 Oct 2026 6:00 pm EDT: Sun 1 Nov 6:00 pm EST.
      { zone: "America/New_York", planned: "2026-10-31T22:00:00Z", now: "2026-10-31T23:00:00Z", expected: "2026-11-01T23:00:00.000Z" },
      // Sat 27 Mar 2027 10:00 GMT: Sun 28 Mar 10:00 BST (24 hours later would be 11:00 am).
      { zone: "Europe/London", planned: "2027-03-27T10:00:00Z", now: "2027-03-27T11:00:00Z", expected: "2027-03-28T09:00:00.000Z" },
      // Sat 13 Mar 2027 10:00 EST: Sun 14 Mar 10:00 EDT.
      { zone: "America/New_York", planned: "2027-03-13T15:00:00Z", now: "2027-03-13T16:00:00Z", expected: "2027-03-14T14:00:00.000Z" },
    ];
    for (const c of cases) {
      const own = await freshAccount();
      const item = await post({ socialAccountId: own, scheduledAt: new Date(c.planned) });
      expect((await nextFreeTime(own, item.id, item.scheduledAt, c.zone, new Date(c.now)))!.toISOString(), `${c.zone} ${c.planned}`).toBe(c.expected);
    }
  });

  it("steps over taken days by local dates too", async () => {
    const { nextFreeTime } = await import("@/lib/plan-automation");
    // London: Fri 23 Oct 2026 10:00 BST was missed, and Sat 24 Oct is taken at 10:30 BST, so Sun 25 Oct 10:00 GMT.
    const own = await freshAccount();
    const late = await post({ socialAccountId: own, scheduledAt: new Date("2026-10-23T09:00:00Z") });
    await post({ socialAccountId: own, status: "scheduled", scheduledAt: new Date("2026-10-24T09:30:00Z") });
    expect((await nextFreeTime(own, late.id, late.scheduledAt, "Europe/London", new Date("2026-10-23T12:00:00Z")))!.toISOString()).toBe("2026-10-25T10:00:00.000Z");
    // New York: on time, but another post is scheduled at its 6:00 pm on Sat 31 Oct, so Sun 1 Nov 6:00 pm EST.
    const ny = await freshAccount();
    const onTime = await post({ socialAccountId: ny, scheduledAt: new Date("2026-10-31T22:00:00Z") });
    await post({ socialAccountId: ny, status: "scheduled", scheduledAt: new Date("2026-10-31T22:00:00Z") });
    expect((await nextFreeTime(ny, onTime.id, onTime.scheduledAt, "America/New_York", new Date("2026-10-30T12:00:00Z")))!.toISOString()).toBe("2026-11-01T23:00:00.000Z");
  });

  it("moves a London account's post by London days in an India workspace, and says so in London time", async () => {
    const ldn = await freshAccount("Europe/London");
    // Sat 24 Oct 2026 10:00 BST, an hour ago: Sun 25 Oct 10:00 GMT.
    const item = await post({ socialAccountId: ldn, scheduledAt: new Date("2026-10-24T09:00:00Z") });
    expect(await automatePlanPost(item.id, new Date("2026-10-24T10:00:00Z"))).toBe("scheduled");
    const after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(after.scheduledAt!.toISOString()).toBe("2026-10-25T10:00:00.000Z");
    const { note } = await db.contentActivity.findFirstOrThrow({ where: { contentItemId: item.id, action: "scheduled" } });
    expect(note).toContain(`Its planned time had passed, so it goes out ${formatWithZone(after.scheduledAt!, "Europe/London")} instead.`);
    expect(note).toContain("(GMT)");
    // Its publish job is due already (the date is in the past): leave none for other test files' job runs.
    await db.job.deleteMany({ where: { idempotencyKey: { startsWith: `publish:${item.id}:` } } });
  });
});

describe("fully automatic plan posts in a London workspace", () => {
  it("moves an India account's post by India days, and one that follows the workspace by London days", async () => {
    const u = await db.user.create({ data: { email: `autoplan-uk${Date.now()}@example.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
    const ws = await db.workspace.create({ data: { name: "UK Bakery", ownerUserId: u.id, automationMode: "automatic", timezone: "Europe/London" } });
    await db.workspaceMember.create({ data: { workspaceId: ws.id, userId: u.id, role: "owner" } });
    await db.subscription.create({ data: { workspaceId: ws.id, planId: "growth", status: "trialing", currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 14 * 86400_000) } });
    await db.brandProfile.create({ data: { workspaceId: ws.id, businessName: "Bloom Bakery", productsServices: toJson(["Sourdough"]) } });
    const plan = await db.contentPlan.create({ data: { workspaceId: ws.id, createdById: u.id, name: "Plan", startDate: "2026-10-20", days: 7, postsPerDay: 1, settings: toJson({ language: "English" }) } });
    const account = async (timezone: string | null) =>
      (await db.socialAccount.create({ data: { workspaceId: ws.id, platform: "linkedin", platformAccountId: `uk-${Date.now()}-${Math.random()}`, username: "uk", displayName: "UK", isDemo: true, timezone } })).id;
    const planPost = async (socialAccountId: string, scheduledAt: string) =>
      db.contentItem.create({ data: { workspaceId: ws.id, createdById: u.id, socialAccountId, contentPlanId: plan.id, title: "Fresh sourdough", hook: "Fresh sourdough every morning.", caption: "Our sourdough is baked by hand.", format: "post", status: "draft", scheduledAt: new Date(scheduledAt) } });

    // India account: Sat 24 Oct 2026 10:00 IST (04:30Z) missed, so Sun 25 Oct 10:00 IST: still 04:30Z, whatever London's clocks do.
    const indian = await planPost(await account("Asia/Kolkata"), "2026-10-24T04:30:00Z");
    expect(await automatePlanPost(indian.id, new Date("2026-10-24T05:30:00Z"))).toBe("scheduled");
    const indianAfter = await db.contentItem.findUniqueOrThrow({ where: { id: indian.id } });
    expect(indianAfter.scheduledAt!.toISOString()).toBe("2026-10-25T04:30:00.000Z");
    expect((await db.contentActivity.findFirstOrThrow({ where: { contentItemId: indian.id, action: "scheduled" } })).note).toContain(`goes out ${formatWithZone(indianAfter.scheduledAt!, "Asia/Kolkata")} instead`);

    // No zone of its own: the workspace's London time, Sat 24 Oct 10:00 BST to Sun 25 Oct 10:00 GMT.
    const follows = await planPost(await account(null), "2026-10-24T09:00:00Z");
    expect(await automatePlanPost(follows.id, new Date("2026-10-24T10:00:00Z"))).toBe("scheduled");
    const followsAfter = await db.contentItem.findUniqueOrThrow({ where: { id: follows.id } });
    expect(followsAfter.scheduledAt!.toISOString()).toBe("2026-10-25T10:00:00.000Z");
    expect((await db.contentActivity.findFirstOrThrow({ where: { contentItemId: follows.id, action: "scheduled" } })).note).toContain("(GMT)");

    // Their publish jobs are due already (these dates are in the past): leave none for other test files' job runs.
    await db.job.deleteMany({ where: { OR: [indian.id, follows.id].map((id) => ({ idempotencyKey: { startsWith: `publish:${id}:` } })) } });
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
