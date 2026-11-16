import { beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/lib/db";
import { toJson } from "@/lib/json";
import { PLAN_CATEGORIES, parsePlanSettings, planSlots, type PlanCategory } from "@/lib/content-plan";
import { isVideoFormat, videoFormatFor } from "@/lib/platforms";
import { fallbackScenes, needsPlanVideo, planVideoTopic } from "@/lib/plan-video";
import { designProblems } from "@/lib/design/slides";
import { attachPlanVideo, writePlanVideo } from "@/app/app/studio/plan/actions";

const session = vi.hoisted(() => ({ ctx: null as unknown }));
vi.mock("@/lib/workspace", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/workspace")>()),
  authorize: async () => session.ctx,
}));
vi.mock("next/cache", () => ({ revalidatePath: () => undefined }));

const cats = (...keys: string[]): PlanCategory[] => keys.map((k) => ({ ...PLAN_CATEGORIES.find((c) => c.key === k)! }));

describe("videos in a content plan", () => {
  it("uses each platform's directly publishable video format", () => {
    expect(videoFormatFor("instagram")).toBe("reel");
    expect(videoFormatFor("facebook")).toBe("video");
    expect(videoFormatFor("linkedin")).toBe("video");
    expect(isVideoFormat("reel")).toBe(true);
    expect(isVideoFormat("story")).toBe(false);
  });

  it("makes every account's 3rd, 6th, … post a video when videos are on", () => {
    const accounts = [
      { id: "a", platform: "instagram" },
      { id: "b", platform: "facebook" },
    ];
    const base = { startDate: "2026-11-20", days: 9, postsPerDay: 1, accounts, format: "auto", categories: cats("tip", "faq"), times: [], best: [] };
    const off = planSlots(base);
    expect(off.every((s) => s.format === "post")).toBe(true);
    const on = planSlots({ ...base, videos: true });
    for (const [id, video] of [["a", "reel"], ["b", "video"]] as const) {
      expect(on.filter((s) => s.accountId === id).map((s) => s.format)).toEqual(["post", "post", video, "post", "post", video, "post", "post", video]);
    }
  });

  it("keeps the setting with the plan, off for plans made before it existed", () => {
    expect(parsePlanSettings(toJson({ format: "auto" })).videos).toBe(false);
    expect(parsePlanSettings(toJson({ videos: true })).videos).toBe(true);
  });

  it("knows which posts still need a video", () => {
    expect(needsPlanVideo({ format: "reel", status: "draft", mediaAssetIds: [] })).toBe(true);
    expect(needsPlanVideo({ format: "video", status: "review", mediaAssetIds: [] })).toBe(true);
    expect(needsPlanVideo({ format: "reel", status: "idea", mediaAssetIds: [] })).toBe(false);
    expect(needsPlanVideo({ format: "reel", status: "scheduled", mediaAssetIds: [] })).toBe(false);
    expect(needsPlanVideo({ format: "reel", status: "draft", mediaAssetIds: ["m1"] })).toBe(false);
    expect(needsPlanVideo({ format: "post", status: "draft", mediaAssetIds: [] })).toBe(false);
  });

  it("makes scenes from the post's own words, without placeholders or hashtags", () => {
    const post = {
      title: "Weekend brunch",
      hook: "Brunch is back this weekend!",
      caption: "Fresh dosas and filter coffee. Try our new millet pancakes. Open from [add the time]. #brunch",
      cta: "Book a table today.",
    };
    const scenes = fallbackScenes(post);
    expect(scenes[0]).toMatchObject({ kind: "cover", title: "Brunch is back this weekend!" });
    expect(scenes.at(-1)).toMatchObject({ kind: "cta", title: "Book a table today." });
    const text = scenes.map((s) => `${s.title} ${s.sub}`).join(" ");
    expect(text).not.toContain("[");
    expect(text).not.toContain("#");
    expect(designProblems({ style: "neon", mode: "video", size: "story", slides: scenes, brand: { name: "", initials: "", handle: "", site: "", color: "" } })).toEqual([]);
    expect(planVideoTopic(post)).toContain("Fresh dosas and filter coffee.");
  });

  it("never cuts a sentence off: a long first line gives way to the post's title", () => {
    const scenes = fallbackScenes({
      title: "Behind the scenes: vegan bowls",
      hook: "Quick question: what's your biggest challenge with eating well on a busy weekday?",
      caption: "Our team starts at six every morning to prep fresh vegetables, grains and sauces for the day. Everything is made in house.",
      cta: "",
    });
    expect(scenes.map((s) => [s.kind, s.title, s.sub])).toEqual([
      ["cover", "Behind the scenes: vegan bowls", ""],
      ["statement", "Everything is made in house.", ""],
      ["cta", "Follow for more", ""],
    ]);
  });
});

describe("making a plan post's video", () => {
  let workspaceId: string;
  let planId: string;
  let accountId: string;
  let userId: string;

  beforeAll(async () => {
    const user = await db.user.create({ data: { email: `planvideo${Date.now()}@example.test`, name: "Owner", passwordHash: "x", emailVerifiedAt: new Date() } });
    userId = user.id;
    const ws = await db.workspace.create({ data: { name: "Video Bakery", ownerUserId: user.id } });
    workspaceId = ws.id;
    await db.workspaceMember.create({ data: { workspaceId, userId, role: "owner" } });
    await db.subscription.create({ data: { workspaceId, planId: "growth", status: "trialing", currentPeriodStart: new Date(), currentPeriodEnd: new Date(Date.now() + 14 * 86400_000) } });
    accountId = (await db.socialAccount.create({ data: { workspaceId, platform: "instagram", platformAccountId: `pv-${Date.now()}`, username: "bakery", displayName: "Bakery" } })).id;
    planId = (await db.contentPlan.create({ data: { workspaceId, createdById: userId, name: "Plan", startDate: "2026-11-20", days: 7, postsPerDay: 1, settings: toJson({ language: "English", videos: true }) } })).id;
    session.ctx = { user, workspace: ws, role: "owner", memberships: [], can: () => true };
  });

  const post = (data: Record<string, unknown> = {}) =>
    db.contentItem.create({
      data: { workspaceId, createdById: userId, socialAccountId: accountId, contentPlanId: planId, title: "Weekend brunch", hook: "Brunch is back!", caption: "Fresh dosas and filter coffee.", format: "reel", status: "draft", ...data },
    });
  const video = () => db.mediaAsset.create({ data: { workspaceId, createdById: userId, fileName: "v.mp4", mimeType: "video/mp4", sizeBytes: 1000, storagePath: `k-${Math.random()}` } });

  it("writes the scenes from the post (from its own text when no AI service is set up)", async () => {
    const item = await post();
    const res = await writePlanVideo({ planId, contentId: item.id });
    expect(res).toMatchObject({ ok: true, data: { ai: false } });
    expect((res as { data: { slides: { title: string }[] } }).data.slides[0]!.title).toBe("Brunch is back!");
  });

  it("puts the video on the post once, and never on a post that has media or is scheduled", async () => {
    const item = await post();
    const asset = await video();
    expect(await attachPlanVideo({ planId, contentId: item.id, mediaAssetId: asset.id, altText: "Short video" })).toMatchObject({ ok: true });
    const after = await db.contentItem.findUniqueOrThrow({ where: { id: item.id } });
    expect(JSON.parse(after.mediaAssetIds)).toEqual([asset.id]);
    expect(after.altText).toBe("Short video");
    expect(after.status).toBe("draft");
    // Again: the post has its video now.
    expect(await attachPlanVideo({ planId, contentId: item.id, mediaAssetId: (await video()).id })).toMatchObject({ ok: false });

    const scheduled = await post({ status: "scheduled" });
    expect(await attachPlanVideo({ planId, contentId: scheduled.id, mediaAssetId: (await video()).id })).toMatchObject({ ok: false });
    expect(await writePlanVideo({ planId, contentId: scheduled.id })).toMatchObject({ ok: false });
  });

  it("only takes a video from this workspace's media library", async () => {
    const item = await post();
    const image = await db.mediaAsset.create({ data: { workspaceId, createdById: userId, fileName: "p.jpg", mimeType: "image/jpeg", sizeBytes: 1000, storagePath: `k-${Math.random()}` } });
    expect(await attachPlanVideo({ planId, contentId: item.id, mediaAssetId: image.id })).toMatchObject({ ok: false });
    const otherWs = await db.workspace.create({ data: { name: "Other", ownerUserId: userId } });
    const foreign = await db.mediaAsset.create({ data: { workspaceId: otherWs.id, createdById: userId, fileName: "v.mp4", mimeType: "video/mp4", sizeBytes: 1000, storagePath: `k-${Math.random()}` } });
    expect(await attachPlanVideo({ planId, contentId: item.id, mediaAssetId: foreign.id })).toMatchObject({ ok: false });
    expect(JSON.parse((await db.contentItem.findUniqueOrThrow({ where: { id: item.id } })).mediaAssetIds)).toEqual([]);
  });
});
