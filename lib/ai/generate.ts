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
export const PROMPT_VERSION = "content-v4";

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
  /** The brand's own past captions, used to imitate style only (optional). */
  voiceExamples?: string[];
};

/** The provider's rate limit was hit: worth retrying later; nothing is wrong with the request. */
export class AiBusyError extends UserError {}

export type GenerationResult = { content: Generated; provider: AiProvider; model: string; promptVersion: string };

const SYSTEM_PROMPT = `You write social media content for small businesses and creators.

Rules you must follow:
- Use only facts given in the brand context or the request. Never invent testimonials, customer names, statistics, percentages, awards, endorsements, prices, or product claims.
- A "fact" is anything a reader could check or rely on. Do not add any of these unless the brand context or request states them:
  - ingredients, materials, sourcing or origin (e.g. "locally sourced", "organic", "handmade", "imported")
  - how often or when something happens (e.g. "every Sunday", "daily", "all week", opening hours, delivery times)
  - quantities, stock or scarcity (e.g. "limited batches", "only a few left", "while stocks last", "selling fast")
  - quality, health or process claims (e.g. "perfected recipe", "healthy", "sugar-free", "award-winning", "the best in town")
  - deadlines, discounts, free items, guarantees, or how to order/pay/deliver beyond what is given
  Words that only set the mood ("delicious", "fresh out of the oven" when freshness is stated, "we can't wait") are fine.
- Restate the given facts exactly. Do not turn a one-time event into a recurring one, or widen a detail (e.g. "7 am on Sunday" must not become "7 am every day").
- If the post would be stronger with a fact you don't have (a price, a result, a review, an ingredient detail), write a clearly marked placeholder in square brackets, e.g. [add the price] or [add a real customer review], and add a reviewFlags entry explaining what to fill in.
- Before answering, re-read your hook, caption, script and CTA and remove any fact that is not in the brand context or request, or replace it with a [placeholder].
- When <voice_examples> are given, write in that voice: similar sentence length, formality, emoji and hashtag habits, punctuation and how posts open and close. They show style only: never reuse their facts, prices, dates, offers, names or claims, and never copy their sentences. Facts still come only from the brand context, request or source.
- When a <source> block is given, the post repurposes that material: pick the one or two points that suit this platform and audience, and rewrite them natively for the platform (don't paste paragraphs). Facts in the source count as given facts; anything else still needs a [placeholder]. Don't quote people from the source unless the source quotes them.
- Never promise guaranteed results, followers, virality, or sales.
- Add a reviewFlags entry for anything that may be a regulated claim (health, finance, legal), or that a human should check.
- Respect the requested language, tone, platform conventions, and length.
- Hashtags: relevant and specific, without the # symbol, within the requested count.
- "script" is only for video formats (reel, short, video, story): a short shot-by-shot script with timings. Return an empty string otherwise.
- "altText" describes the suggested visual for screen-reader users in one or two sentences.
- "rationale" explains in one or two sentences why this angle fits the goal and audience.
- "platformNotes" gives one practical posting tip for this platform and format.`;

/**
 * Claim types models tend to add on their own. Each pattern catches a phrase that states a checkable
 * fact; if the draft uses it but the brand context and request don't, a human must confirm it.
 */
const CLAIM_CHECKS: { label: string; pattern: RegExp }[] = [
  { label: "sourcing or origin", pattern: /\b(locally[- ]sourced|locally[- ]grown|farm[- ]fresh|organic|imported|hand-?made|home-?made|artisan(al)?|natural ingredients|all[- ]natural)\b/i },
  { label: "frequency or schedule", pattern: /\b(every|each) (day|morning|evening|night|week|weekend|month|monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b|\b(daily|weekly|24\/7|all week|round the clock)\b/i },
  { label: "stock or scarcity", pattern: /\b(limited[- ](batch(es)?|stock|quantit(y|ies)|edition|seats|slots|time)|while stocks? lasts?|only \d+ (left|available)|selling (out )?fast|sells? out|few left)\b/i },
  { label: "quality or health claim", pattern: /\b(award[- ]winning|best in (town|the city|the area)|no\.? ?1|number one|perfected|guaranteed|sugar[- ]free|gluten[- ]free|preservative[- ]free|chemical[- ]free|healthy|healthiest|clinically|certified)\b/i },
  // Superlative boasts: claims about being better than others that the brand hasn't stated.
  { label: "quality boast", pattern: /\b(finest|freshest|premium|(top|best|highest|finest)[- ]quality|world[- ]class|unbeatable|unmatched|superior|second to none|like no other)\b/i },
  { label: "discount or free offer", pattern: /\b(\d+ ?% off|discount|free (delivery|shipping|gift|sample|trial|coffee|tea|drink|dessert|cookie|item)|complimentary|buy one get one|bogo)\b/i },
  { label: "event or partnership", pattern: /\b(partner(ed|s|ing)? with|in partnership with|collaborat(e|ed|ing|ion) with|bake-?off|workshop|contest|giveaway|competition|pop-?up)\b/i },
  { label: "customer story or review", pattern: /\b(customer (story|stories|review|reviews|says|said)|testimonial|our customers (love|say|rave))\b/i },
];

/** Models often write non-breaking or Unicode hyphens ("limited‑time"); match them like "-". */
export function normalizeHyphens(text: string) {
  return text.replace(/[­‐-―−]/g, "-");
}

/** Adds a review flag for each claim the draft makes that isn't backed by the brand context or the request. */
export function flagUnsupportedClaims(content: Generated, source: string): Generated {
  const draft = normalizeHyphens([content.hook, content.caption, content.script, content.cta].join("\n"));
  const sourceText = normalizeHyphens(source);
  const flags: string[] = [];
  for (const { label, pattern } of CLAIM_CHECKS) {
    const match = draft.match(pattern);
    if (!match) continue;
    if (pattern.test(sourceText)) continue;
    flags.push(`Check this ${label}: “${match[0]}” wasn't in your brief or brand profile. Remove it or confirm it's true.`);
  }
  return flags.length ? { ...content, reviewFlags: [...content.reviewFlags, ...flags] } : content;
}

/**
 * `forClaimCheck` leaves out the voice examples: they're style references, so a claim that appears
 * in an old caption must still be flagged when it shows up in a new draft.
 */
export function buildUserPrompt(input: GenerateInput, brand: BrandContext, pillar: string | null, opts: { forClaimCheck?: boolean } = {}) {
  const examples = opts.forClaimCheck ? [] : (brand.voiceExamples ?? []).slice(0, 10);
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
    ...(examples.length
      ? [``, `<voice_examples>`, `Past captions from this brand. Match the voice; do not reuse any facts from them.`, ...examples.map((e, i) => `--- Example ${i + 1}\n${e}`), `</voice_examples>`]
      : []),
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
    input.notes && `Notes from the business for this plan (use them only where they fit this post; facts in them count as given): ${input.notes}`,
    `</request>`,
    ...(input.source ? [``, `<source>`, input.source, `</source>`] : []),
  ];
  return lines.filter((l) => l !== false && l !== null && l !== undefined && l !== "").join("\n");
}

let client: Anthropic | null = null;

export async function generateContent(input: GenerateInput, brand: BrandContext, pillar: string | null): Promise<GenerationResult> {
  const provider = resolveAiProvider(env);
  if (provider === "offline-template") {
    return { content: offlineTemplate(input, brand, pillar), provider: "offline-template", model: "template", promptVersion: PROMPT_VERSION };
  }
  const result =
    provider === "xai" || provider === "groq"
      ? await generateWithChatApi(provider, input, brand, pillar)
      : await generateWithAnthropic(input, brand, pillar);
  return { ...result, content: flagUnsupportedClaims(result.content, buildUserPrompt(input, brand, pillar, { forClaimCheck: true })) };
}

async function generateWithAnthropic(input: GenerateInput, brand: BrandContext, pillar: string | null): Promise<GenerationResult> {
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
    if (err instanceof Anthropic.RateLimitError) throw new AiBusyError("The AI service is busy. Please try again in a minute.");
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

export const CHAT_PROVIDERS = {
  xai: { name: "xAI", keyName: "XAI_API_KEY", key: () => env.XAI_API_KEY, model: () => env.XAI_MODEL },
  groq: { name: "Groq", keyName: "GROQ_API_KEY", key: () => env.GROQ_API_KEY, model: () => env.GROQ_MODEL },
} as const;

/** A 400 caused by the model's own output (invalid JSON), which usually succeeds on retry. */
export function isRetryableModelSlip(body: string): boolean {
  return /json_validate_failed|failed to generate json/i.test(body);
}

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
    // Groq sometimes returns 400 json_validate_failed when the model produced invalid JSON once;
    // that's a one-off model slip, not a bad request, so it's worth another attempt.
    if (res.status === 400 && attempt < 2 && isRetryableModelSlip(await res.clone().text().catch(() => ""))) {
      console.warn(`[ai] ${cfg.name} returned invalid JSON; retrying`);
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
    if (res.status === 429) throw new AiBusyError("The AI service is busy. Please try again in a minute.");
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
  const video = ["reel", "video", "story"].includes(input.format);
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
