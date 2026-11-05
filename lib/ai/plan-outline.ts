import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod/v4";
import { env } from "@/lib/env";
import { resolveAiProvider } from "@/lib/ai/provider";
import { CHAT_ENDPOINTS, buildChatRequest, parseChatResponse } from "@/lib/ai/chat-completions";
import { CHAT_PROVIDERS, isRetryableModelSlip, type BrandContext } from "@/lib/ai/generate";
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

let client: Anthropic | null = null;

/**
 * Asks the AI for one distinct topic per slot. Returns [] when no AI is configured or the call
 * fails: the plan then uses template topics, so a busy AI never blocks creating the plan.
 */
export async function outlineTopics(slots: PlannedSlot[], brand: BrandContext, opts: { goal: string; notes: string; recentTitles: string[] }): Promise<Topic[]> {
  const provider = resolveAiProvider(env);
  if (provider === "offline-template" || !slots.length) return [];
  const user = buildOutlinePrompt(slots, brand, opts);
  try {
    if (provider === "anthropic") {
      client ??= new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 60_000, maxRetries: 1 });
      const res = await client.beta.messages.parse({
        model: env.AI_MODEL,
        max_tokens: 8000,
        system: OUTLINE_SYSTEM,
        output_config: { effort: "low", format: betaZodOutputFormat(outlineSchema) },
        messages: [{ role: "user", content: user }],
      });
      return res.parsed_output?.topics ?? [];
    }
    const cfg = CHAT_PROVIDERS[provider];
    const body = JSON.stringify(buildChatRequest(cfg.model(), OUTLINE_SYSTEM, user, outlineSchema));
    for (let attempt = 0; attempt < 2; attempt++) {
      const res = await fetch(CHAT_ENDPOINTS[provider], {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${cfg.key()}` },
        body,
        signal: AbortSignal.timeout(45_000),
      });
      if (res.status === 400 && attempt === 0 && isRetryableModelSlip(await res.clone().text().catch(() => ""))) continue;
      if (!res.ok) {
        console.error(`[plan] outline ${cfg.name} error`, res.status);
        return [];
      }
      const outcome = parseChatResponse(await res.json(), outlineSchema, cfg.model());
      return outcome.ok ? outcome.data.topics : [];
    }
    return [];
  } catch (err) {
    console.error("[plan] outline failed; using template topics", err instanceof Error ? err.message : err);
    return [];
  }
}
