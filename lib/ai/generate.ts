import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod/v4";
import { env } from "@/lib/env";
import { getPlatform, FORMAT_LABELS, type Format } from "@/lib/platforms";
import { UserError } from "@/lib/action";
import type { GenerateInput } from "@/lib/validation";
import { misplacedKeyWarning, resolveAiProvider, type AiProvider } from "@/lib/ai/provider";
import { CHAT_ENDPOINTS, buildChatRequest, parseChatResponse } from "@/lib/ai/chat-completions";

/** Bump when the prompt changes so stored drafts record which prompt produced them. */
export const PROMPT_VERSION = "content-v1";

export const generatedSchema = z.object({
  hook: z.string(),
  caption: z.string(),
  script: z.string(),
  cta: z.string(),
  hashtags: z.array(z.string()),
  altText: z.string(),
  rationale: z.string(),
  platformNotes: z.string(),
  reviewFlags: z.array(z.string()),
});
export type Generated = z.infer<typeof generatedSchema>;

export type BrandContext = {
  businessName: string;
  category: string;
  audienceDescription: string;
  location: string;
  productsServices: string[];
  differentiators: string;
  offers: string;
  ctaPreferences: string[];
  avoidTerms: string[];
  complianceNotes: string;
  website: string;
};

export type GenerationResult = { content: Generated; provider: AiProvider; model: string; promptVersion: string };

const SYSTEM_PROMPT = `You write social media content for small businesses and creators.

Rules you must follow:
- Use only facts given in the brand context or the request. Never invent testimonials, customer names, statistics, percentages, awards, endorsements, prices, or product claims.
- If the post would be stronger with a fact you don't have (a price, a result, a review), write a clearly marked placeholder in square brackets, e.g. [add a real customer review], and add a reviewFlags entry explaining what to fill in.
- Never promise guaranteed results, followers, virality, or sales.
- Add a reviewFlags entry for anything that may be a regulated claim (health, finance, legal), or that a human should check.
- Respect the requested language, tone, platform conventions, and length.
- Hashtags: relevant and specific, without the # symbol, within the requested count.
- "script" is only for video formats (reel, short, video, story): a short shot-by-shot script with timings. Return an empty string otherwise.
- "altText" describes the suggested visual for screen-reader users in one or two sentences.
- "rationale" explains in one or two sentences why this angle fits the goal and audience.
- "platformNotes" gives one practical posting tip for this platform and format.`;

function buildUserPrompt(input: GenerateInput, brand: BrandContext, pillar: string | null) {
  const p = getPlatform(input.platform);
  const lengthHint = { short: "under 300 characters", medium: "about 400–800 characters", long: "up to 1,500 characters" }[input.length];
  const lines = [
    `<brand>`,
    `Business: ${brand.businessName || "(not set)"}${brand.category ? ` — ${brand.category}` : ""}`,
    brand.location && `Location: ${brand.location}`,
    brand.website && `Website: ${brand.website}`,
    brand.audienceDescription && `Audience: ${brand.audienceDescription}`,
    brand.productsServices.length > 0 && `Products/services: ${brand.productsServices.join("; ")}`,
    brand.differentiators && `Differentiators: ${brand.differentiators}`,
    brand.offers && `Current offers: ${brand.offers}`,
    brand.ctaPreferences.length > 0 && `Preferred CTAs: ${brand.ctaPreferences.join("; ")}`,
    brand.avoidTerms.length > 0 && `Never use these words/topics: ${brand.avoidTerms.join(", ")}`,
    brand.complianceNotes && `Compliance notes: ${brand.complianceNotes}`,
    `</brand>`,
    ``,
    `<request>`,
    `Platform: ${p.name} (caption limit ${p.captionLimit} characters, ${p.recommendedHashtags[0]}–${p.recommendedHashtags[1]} hashtags recommended)`,
    `Format: ${FORMAT_LABELS[input.format as Format]}`,
    `Goal: ${input.goal}`,
    pillar && `Content pillar: ${pillar}`,
    `Topic: ${input.topic}`,
    `Tone: ${input.tone}`,
    `Language: ${input.language}`,
    `Caption length: ${lengthHint}`,
    input.cta && `Call to action to use: ${input.cta}`,
    input.include && `Must include: ${input.include}`,
    input.exclude && `Must avoid: ${input.exclude}`,
    `</request>`,
  ];
  return lines.filter((l) => l !== false && l !== null && l !== undefined && l !== "").join("\n");
}

let client: Anthropic | null = null;

export async function generateContent(input: GenerateInput, brand: BrandContext, pillar: string | null): Promise<GenerationResult> {
  const provider = resolveAiProvider(env);
  if (provider === "xai" || provider === "groq") return generateWithChatApi(provider, input, brand, pillar);
  if (provider === "offline-template") {
    return { content: offlineTemplate(input, brand, pillar), provider: "offline-template", model: "template", promptVersion: PROMPT_VERSION };
  }
  client ??= new Anthropic({ apiKey: env.ANTHROPIC_API_KEY, timeout: 90_000, maxRetries: 2 });
  try {
    const response = await client.beta.messages.parse({
      model: env.AI_MODEL,
      max_tokens: 16000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: SYSTEM_PROMPT,
      output_config: { effort: "low", format: betaZodOutputFormat(generatedSchema) },
      messages: [{ role: "user", content: buildUserPrompt(input, brand, pillar) }],
    });
    if (response.stop_reason === "refusal") {
      throw new UserError("The AI declined this request. Try rephrasing the topic.");
    }
    const parsed = response.parsed_output ? generatedSchema.safeParse(response.parsed_output) : null;
    if (!parsed?.success) throw new UserError("The AI returned an incomplete draft. Please try again.");
    return { content: parsed.data, provider: "anthropic", model: response.model, promptVersion: PROMPT_VERSION };
  } catch (err) {
    if (err instanceof UserError) throw err;
    if (err instanceof Anthropic.RateLimitError) throw new UserError("The AI service is busy. Please try again in a minute.");
    if (err instanceof Anthropic.AuthenticationError) {
      console.error(`[ai] authentication failed — ${misplacedKeyWarning(env) ?? "check ANTHROPIC_API_KEY"}`);
      throw new UserError("AI generation is misconfigured. Contact your workspace admin.");
    }
    if (err instanceof Anthropic.APIError) {
      console.error("[ai] API error", err.status);
      throw new UserError("The AI service had a problem. Please try again.");
    }
    throw err;
  }
}

const CHAT_PROVIDERS = {
  xai: { name: "xAI", keyName: "XAI_API_KEY", key: () => env.XAI_API_KEY, model: () => env.XAI_MODEL },
  groq: { name: "Groq", keyName: "GROQ_API_KEY", key: () => env.GROQ_API_KEY, model: () => env.GROQ_MODEL },
} as const;

/** xAI (Grok) and Groq share the OpenAI-compatible chat completions API with strict JSON schema output. */
async function generateWithChatApi(
  provider: keyof typeof CHAT_PROVIDERS,
  input: GenerateInput,
  brand: BrandContext,
  pillar: string | null,
): Promise<GenerationResult> {
  const cfg = CHAT_PROVIDERS[provider];
  const model = cfg.model();
  const body = JSON.stringify(buildChatRequest(model, SYSTEM_PROMPT, buildUserPrompt(input, brand, pillar), generatedSchema));
  let res: Response | null = null;
  // Same policy as the Anthropic SDK: retry rate limits and server errors twice with a short backoff.
  for (let attempt = 0; attempt < 3; attempt++) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, 1000 * 2 ** (attempt - 1)));
    try {
      res = await fetch(CHAT_ENDPOINTS[provider], {
        method: "POST",
        headers: { "content-type": "application/json", authorization: `Bearer ${cfg.key()}` },
        body,
        signal: AbortSignal.timeout(90_000),
      });
    } catch (err) {
      console.error(`[ai] ${cfg.name} request failed`, err instanceof Error ? err.name : err);
      res = null;
      continue;
    }
    if (res.status !== 429 && res.status < 500) break;
  }
  if (!res) throw new UserError("The AI service had a problem. Please try again.");
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    console.error(`[ai] ${cfg.name} error`, res.status, detail.slice(0, 300));
    // xAI reports a bad key as 400 "invalid-argument", not 401.
    if (res.status === 401 || res.status === 403 || /api key/i.test(detail)) {
      console.error(`[ai] authentication failed — ${misplacedKeyWarning(env) ?? `check ${cfg.keyName}`}`);
      throw new UserError("AI generation is misconfigured. Contact your workspace admin.");
    }
    if (res.status === 429) throw new UserError("The AI service is busy. Please try again in a minute.");
    throw new UserError("The AI service had a problem. Please try again.");
  }
  const outcome = parseChatResponse(await res.json(), generatedSchema, model);
  if (!outcome.ok) {
    if (outcome.reason === "refusal") throw new UserError("The AI declined this request. Try rephrasing the topic.");
    throw new UserError("The AI returned an incomplete draft. Please try again.");
  }
  return { content: outcome.data, provider, model: outcome.model, promptVersion: PROMPT_VERSION };
}

/**
 * Offline generator used when no AI provider is configured (local development, tests).
 * It assembles a structured draft from the brand profile only, and is clearly labelled in the UI.
 */
export function offlineTemplate(input: GenerateInput, brand: BrandContext, pillar: string | null): Generated {
  const name = brand.businessName || "our team";
  const topic = input.topic.replace(/\.$/, "");
  const audience = brand.audienceDescription ? brand.audienceDescription.split(/[.\n]/)[0]!.trim() : "people like you";
  const cta = input.cta || brand.ctaPreferences[0] || (input.goal === "leads" || input.goal === "sales" ? "Send us a message to learn more" : "Tell us what you think in the comments");
  const hooks: Record<string, string> = {
    awareness: `Here's something most people don't know about ${topic.toLowerCase()}.`,
    engagement: `Quick question: what's your biggest challenge with ${topic.toLowerCase()}?`,
    followers: `Save this if ${topic.toLowerCase()} is on your mind this week.`,
    leads: `Thinking about ${topic.toLowerCase()}? Start here.`,
    sales: `${topic} — here's what's included and who it's for.`,
    retention: `A small thank-you, and a tip on ${topic.toLowerCase()}.`,
  };
  const body = [
    `At ${name}, we get asked about ${topic.toLowerCase()} a lot${brand.location ? ` here in ${brand.location}` : ""}.`,
    `If you're ${audience.toLowerCase().startsWith("people") ? "one of the " + audience.toLowerCase() : audience.toLowerCase()}, here are three things worth knowing:`,
    `1. [Point one — a practical tip]\n2. [Point two — a common mistake to avoid]\n3. [Point three — how ${name} can help]`,
  ];
  if (input.length === "short") body.splice(1, 2, `[Add one practical tip about ${topic.toLowerCase()}.]`);
  if (input.length === "long") body.push(`[Add a short real example from your work — only with permission and real details.]`);
  const words = `${topic} ${brand.category} ${pillar ?? ""}`
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3);
  const p = getPlatform(input.platform);
  const hashtags = [...new Set(words)].slice(0, Math.max(p.recommendedHashtags[1], 1)).map((w) => w.replace(/\s/g, ""));
  const video = ["reel", "short", "video", "story"].includes(input.format);
  return {
    hook: hooks[input.goal] ?? hooks.engagement!,
    caption: body.join("\n\n"),
    script: video
      ? `0–3s: On-screen text with the hook. Show [your product/space].\n3–10s: Explain point one while showing [b-roll].\n10–20s: Points two and three with quick cuts.\n20–25s: Call to action on screen: “${cta}”.`
      : "",
    cta,
    hashtags,
    altText: `[Describe the image: e.g. ${name} team member explaining ${topic.toLowerCase()}.]`,
    rationale: `A ${input.goal}-focused angle on “${topic}” aimed at ${audience.toLowerCase()}, using your preferred call to action.`,
    platformNotes: p.publishingNotes,
    reviewFlags: ["Offline template: replace the [bracketed placeholders] with real details before publishing."],
  };
}
