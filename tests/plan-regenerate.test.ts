import { describe, expect, it } from "vitest";
import { db } from "@/lib/db";
import { toJson } from "@/lib/json";
import { buildUserPrompt } from "@/lib/ai/generate";
import { generateSchema } from "@/lib/validation";
import { parsePlanSettings, planPostBrief, type OutlineEntry } from "@/lib/content-plan";
import type { WorkspaceContext } from "@/lib/workspace";
import { loadStudioItem } from "@/app/app/studio/load";

const entry = (over: Partial<OutlineEntry>): OutlineEntry => ({ id: "p1", title: "Outline title", angle: "", category: "tip", pillarId: null, why: "", source: "ai", ...over });
const settings = (over: Record<string, unknown> = {}) => parsePlanSettings(JSON.stringify(over));
const brand = {
  businessName: "Annam Bakery", category: "", location: "", website: "", audienceDescription: "", productsServices: [], differentiators: "",
  offers: "", ctaPreferences: [], avoidTerms: [], complianceNotes: "", voiceExamples: [],
} as unknown as Parameters<typeof buildUserPrompt>[1];

describe("writing a plan post again (B11)", () => {
  it("uses the post's title and outline angle as the topic, and the plan's tone, language, length and notes", () => {
    const s = settings({
      tone: "playful", language: "Tamil", length: "long", cta: "Order on WhatsApp", notes: "We open at 7am.", hashtags: "few",
      outline: [entry({ id: "other", title: "Another post", angle: "Not this one" }), entry({ id: "p1", title: "Fresh bread tips", angle: "How to keep a loaf soft for three days" })],
    });
    expect(planPostBrief(s, { id: "p1", title: "Fresh bread tips" })).toEqual({
      topic: "Fresh bread tips. How to keep a loaf soft for three days",
      tone: "playful",
      language: "Tamil",
      length: "long",
      cta: "Order on WhatsApp",
      notes: "We open at 7am.",
      hashtags: "few",
    });
  });

  it("follows a title edited since the plan was made, and falls back to the outline's when the post has none", () => {
    const s = settings({ outline: [entry({ title: "Outline title.", angle: "The angle" })] });
    expect(planPostBrief(s, { id: "p1", title: "My new title" }).topic).toBe("My new title. The angle");
    expect(planPostBrief(s, { id: "p1", title: "  " }).topic).toBe("Outline title. The angle");
  });

  it("still gives a topic for a post missing from the outline, and plan defaults for an old or broken plan", () => {
    expect(planPostBrief(settings({ language: "Tamil" }), { id: "gone", title: "Festival greetings" })).toMatchObject({ topic: "Festival greetings", language: "Tamil" });
    const old = planPostBrief(parsePlanSettings("not json"), { id: "p1", title: "Festival greetings" });
    expect(old).toEqual({ topic: "Festival greetings", tone: "friendly", language: "English", length: "medium", cta: "", notes: "", hashtags: "recommended" });
  });

  it("always fits what the AI action accepts, and the prompt asks for the plan's language", () => {
    const s = settings({
      language: "Tamil", tone: "calm", length: "short", notes: "n".repeat(3000), cta: "c".repeat(500),
      outline: [entry({ title: "t".repeat(150), angle: "a".repeat(400) })],
    });
    const b = planPostBrief(s, { id: "p1", title: "t".repeat(200) });
    expect(b.topic.length).toBeLessThanOrEqual(500);
    const input = generateSchema.parse({ platform: "instagram", format: "post", goal: "engagement", topic: b.topic, tone: b.tone, language: b.language, length: b.length, cta: b.cta, notes: b.notes });
    const prompt = buildUserPrompt(input, brand, null);
    expect(prompt).toContain("Language: Tamil");
    expect(prompt).toContain("Tone: calm");
    expect(prompt).toContain("Caption length: under 300 characters");
    expect(prompt).toContain("Notes from the business for this plan");
  });

  it("is carried into the editor for a drafted plan post, and not for an ordinary post", async () => {
    const stamp = `${Date.now()}${Math.random().toString(36).slice(2, 8)}`;
    const user = await db.user.create({ data: { email: `b11-${stamp}@example.test`, name: "Planner", passwordHash: "x", emailVerifiedAt: new Date() } });
    const ws = await db.workspace.create({ data: { name: "B11 WS", ownerUserId: user.id } });
    const other = await db.workspace.create({ data: { name: "B11 other WS", ownerUserId: user.id } });
    const plan = await db.contentPlan.create({ data: { workspaceId: ws.id, createdById: user.id, name: "Tamil plan", startDate: "2026-12-01", days: 7, postsPerDay: 1, settings: toJson({ outline: [] }) } });
    // Already drafted: it has a caption, which is when the editor used to open with no topic at all.
    const post = await db.contentItem.create({
      data: { workspaceId: ws.id, createdById: user.id, contentPlanId: plan.id, title: "Pongal sweets", caption: "பொங்கல் வாழ்த்துக்கள்", status: "draft" },
    });
    await db.contentPlan.update({
      where: { id: plan.id },
      data: { settings: toJson({ tone: "inspiring", language: "Tamil", length: "short", notes: "Shop closed on Pongal day.", hashtags: "none", outline: [entry({ id: post.id, title: "Pongal sweets", angle: "Which sweets to order early" })] }) },
    });
    const plain = await db.contentItem.create({ data: { workspaceId: ws.id, createdById: user.id, title: "Plain post", caption: "Hello", status: "draft" } });
    const ctx = { workspace: ws } as unknown as WorkspaceContext;

    const item = await loadStudioItem(ctx, post.id);
    expect(item?.plan).toEqual({
      topic: "Pongal sweets. Which sweets to order early",
      tone: "inspiring",
      language: "Tamil",
      length: "short",
      cta: "",
      notes: "Shop closed on Pongal day.",
      hashtags: "none",
    });
    expect((await loadStudioItem(ctx, plain.id))?.plan).toBeNull();
    // Another workspace can't open the post, so it never sees the plan's brief either.
    expect(await loadStudioItem({ workspace: other } as unknown as WorkspaceContext, post.id)).toBeNull();
  });
});
