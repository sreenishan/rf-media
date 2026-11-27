import "server-only";
import { z } from "zod/v4";
import type { BrandContext } from "@/lib/ai/generate";
import { structuredCall } from "@/lib/ai/structured";
import { getPlatform } from "@/lib/platforms";
import type { PlannedSlot, Topic } from "@/lib/content-plan";

export const outlineSchema = z.object({ topics: z.array(z.object({ title: z.string(), angle: z.string() })) });

const OUTLINE_SYSTEM = `You plan social media posts for a small business.

Return exactly one topic per numbered slot, in the same order.
- title: a short internal working title (under 80 characters, English), specific to this business.
- angle: one or two sentences on what the post says and why it suits its category and goal.
- Every topic must be clearly different from every other topic and from the recent titles listed.
- Each topic must fit its slot's category and platform.
- Use only facts from the brand profile. Never invent prices, offers, results, reviews, statistics, awards or events. If a category needs a fact you don't have (an offer, a price), make the angle say "[add the details]" instead of inventing it.
- Never plan a post around an offer, discount, free item, event, contest, partnership, collaboration, award, customer story or review unless the brand profile or notes state it. For an offers or customer-proof category without such facts, plan a post that invites customers to ask or share (e.g. "Tell us your favourite…"), or describes what the business offers in general.
- Spread topics across the listed products and services.`;

export function buildOutlinePrompt(slots: PlannedSlot[], brand: BrandContext, opts: { goal: string; notes: string; recentTitles: string[] }) {
  const lines = [
    `<brand>`,
    `Business: ${brand.businessName || "(not set)"}${brand.category ? ` — ${brand.category}` : ""}`,
    brand.location && `Location: ${brand.location}`,
    brand.audienceDescription && `Audience: ${brand.audienceDescription}`,
    brand.productsServices.length > 0 && `Products/services: ${brand.productsServices.join("; ")}`,
    brand.differentiators && `Differentiators: ${brand.differentiators}`,
    brand.offers && `Current offers: ${brand.offers}`,
    brand.avoidTerms.length > 0 && `Never use these words/topics: ${brand.avoidTerms.join(", ")}`,
    `</brand>`,
    ``,
    `Goal for the plan: ${opts.goal}`,
    opts.notes && `Notes from the business: ${opts.notes}`,
    opts.recentTitles.length > 0 && `Recent post titles (don't repeat these): ${opts.recentTitles.slice(0, 40).join(" | ")}`,
    ``,
    `<slots>`,
    ...slots.map((s, i) => `${i + 1}. ${s.date} · ${getPlatform(s.platform).name} ${s.format} · category: ${s.category.label} (${s.category.hint})`),
    `</slots>`,
  ];
  return lines.filter((l) => l !== false && l !== null && l !== undefined && l !== "").join("\n");
}

/**
 * Asks the AI for one distinct topic per slot. Returns [] when no AI is configured or the call
 * fails: the plan then uses template topics, so a busy AI never blocks creating the plan.
 * `ai` is set when the AI answered (one AI generation to count).
 */
export async function outlineTopics(
  slots: PlannedSlot[],
  brand: BrandContext,
  opts: { goal: string; notes: string; recentTitles: string[] },
): Promise<{ topics: Topic[]; ai: { provider: string; model: string } | null }> {
  if (!slots.length) return { topics: [], ai: null };
  try {
    const res = await structuredCall(outlineSchema, OUTLINE_SYSTEM, buildOutlinePrompt(slots, brand, opts), { timeoutMs: 45_000, label: "plan" });
    // `ai` says an AI call succeeded, so the caller counts it as one AI generation.
    return res ? { topics: res.data.topics, ai: { provider: res.provider, model: res.model } } : { topics: [], ai: null };
  } catch (err) {
    console.error("[plan] outline failed; using template topics", err instanceof Error ? err.message : err);
    return { topics: [], ai: null };
  }
}
