import { getPlatform } from "@/lib/platforms";
import { countHashtags, countMentions, IG_LIMITS, instagramMediaIssues, type IgMediaFacts } from "@/lib/integrations/instagram-parse";
import { facebookMediaIssues } from "@/lib/integrations/facebook-parse";
import { xMediaIssues, xTextLength } from "@/lib/integrations/x-parse";

/**
 * Deterministic safety/quality checks applied to every draft (AI-generated or not).
 * These never block saving; they surface items a human should review before publishing.
 */
const CLAIM_PATTERNS: { re: RegExp; flag: string }[] = [
  { re: /\bguarantee(d|s)?\b/i, flag: "Contains a guarantee — make sure you can honour it, or remove it." },
  { re: /\b100\s?%/i, flag: "Contains an absolute “100%” claim — verify or soften it." },
  { re: /\b(cure[sd]?|heal(s|ed)?|treat(s|ed)? (all|any))\b/i, flag: "Possible medical/health claim — needs review for regulatory compliance." },
  { re: /\b(clinically|scientifically) (proven|tested)\b/i, flag: "“Proven” claim — only keep if you have published evidence." },
  { re: /(\bno\.?\s?1\b|#1\b|\bnumber one\b|\bbest in (the )?(city|town|india|world)\b)/i, flag: "Superlative ranking claim — needs a verifiable source." },
  { re: /\b\d{1,3}(\.\d+)?\s?%/, flag: "Contains a statistic — confirm the source before publishing." },
  { re: /\b(doctor|dermatologist|expert)s? recommended\b/i, flag: "Endorsement claim — confirm it's real and permitted." },
  { re: /\b(risk[- ]free|zero risk|no side effects)\b/i, flag: "Risk-free claim — likely needs review." },
  { re: /\b(double|triple|10x) your (income|money|followers|sales)\b/i, flag: "Outcome promise — avoid guaranteed-results language." },
  { re: /[“"][^”"]{12,}[”"]\s*[-—–]\s*[A-Z][a-z]+/, flag: "Looks like a customer quote — only use real testimonials with permission." },
];

export type ReviewInput = {
  platform: string;
  format?: string;
  hook?: string;
  caption: string;
  script?: string;
  cta?: string;
  hashtags: string[];
};

export function reviewContent(input: ReviewInput, brand: { avoidTerms: string[]; complianceNotes?: string }) {
  const flags: string[] = [];
  const text = [input.hook, input.caption, input.script, input.cta].filter(Boolean).join("\n");
  for (const { re, flag } of CLAIM_PATTERNS) if (re.test(text) && !flags.includes(flag)) flags.push(flag);
  for (const term of brand.avoidTerms) {
    if (term && new RegExp(`\\b${term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(text)) {
      flags.push(`Uses “${term}”, which is on your brand's avoid list.`);
    }
  }
  return flags;
}

export type Validation = { level: "error" | "warning"; message: string };

/** The first unfilled AI [placeholder] in the text that would be posted, if any. */
export function findPlaceholder(input: { hook?: string | null; caption: string; cta?: string | null }): string | null {
  return [input.hook ?? "", input.caption, input.cta ?? ""].join("\n").match(/\[[^\]\n]{2,80}\]/)?.[0] ?? null;
}

/**
 * Platform format validation shown live in the editor and enforced before scheduling. `media`, when
 * given, adds the platform's media rules (Instagram, Facebook); `direct` says the post will be published through
 * the API, where those rules are enforced, rather than posted by hand from a reminder.
 */
export function validateForPlatform(input: ReviewInput & { mediaCount: number; media?: IgMediaFacts[]; direct?: boolean }): Validation[] {
  const p = getPlatform(input.platform);
  const out: Validation[] = [];
  const full = composeCaption(input);
  if (!input.caption.trim() && !input.hook?.trim()) out.push({ level: "error", message: "Add a caption before scheduling." });
  // X counts as twitter-text does: links 23 characters, emoji and CJK characters 2.
  const length = p.id === "x" ? xTextLength(full) : full.length;
  if (length > p.captionLimit) out.push({ level: "error", message: `Caption is ${length} characters${p.id === "x" ? " as X counts them" : ""}; ${p.name} allows ${p.captionLimit}.` });
  // Instagram counts hashtags written into the caption as well as the hashtag list.
  const tagCount = p.id === "instagram" ? Math.max(input.hashtags.length, countHashtags(full)) : input.hashtags.length;
  if (tagCount > p.hashtagLimit) out.push({ level: "error", message: `${p.name} allows up to ${p.hashtagLimit} hashtags${p.id === "instagram" ? `, including any in the caption (this post has ${tagCount})` : ""}.` });
  else if (input.hashtags.length > p.recommendedHashtags[1]) out.push({ level: "warning", message: `${input.hashtags.length} hashtags is more than the ${p.recommendedHashtags[0]}–${p.recommendedHashtags[1]} usually recommended for ${p.name}.` });
  if (p.id === "instagram") {
    const mentions = countMentions(full);
    if (mentions > IG_LIMITS.mentions) out.push({ level: "error", message: `Instagram allows up to ${IG_LIMITS.mentions} @mentions in a post; this one has ${mentions}.` });
    if (input.media) out.push(...instagramMediaIssues(input.format ?? "post", input.media, !!input.direct));
  }
  if (p.id === "facebook" && input.media) out.push(...facebookMediaIssues(input.format ?? "post", input.media, !!input.direct));
  if (p.id === "x" && input.media) out.push(...xMediaIssues(input.media, !!input.direct));
  if (input.format && !p.formats.includes(input.format as never)) out.push({ level: "error", message: `${p.name} doesn't support the “${input.format}” format.` });
  const needsMedia = ["instagram", "youtube", "tiktok", "pinterest"].includes(p.id) || ["carousel", "reel", "short", "video", "story", "pin"].includes(input.format ?? "");
  if (needsMedia && input.mediaCount === 0) out.push({ level: "error", message: `Add at least one image or video — ${p.name} requires media for this format.` });
  if (input.format === "carousel" && input.mediaCount > 0 && input.mediaCount < 2) out.push({ level: "error", message: "Carousels need at least 2 media items." });
  // AI drafts mark missing facts as [placeholders]; they must never reach a platform unfilled.
  const placeholder = findPlaceholder(input);
  if (placeholder) out.push({ level: "error", message: `Replace the placeholder ${placeholder} with real details (or remove it) before scheduling.` });
  return out;
}

/** The text actually sent to the platform: hook, caption, CTA, hashtags. */
export function composeCaption(input: { hook?: string; caption: string; cta?: string; hashtags: string[] }) {
  const parts = [input.hook?.trim(), input.caption.trim(), input.cta?.trim()].filter(Boolean) as string[];
  // Avoid repeating the hook/CTA if the caption already contains them.
  const unique = parts.filter((p, i) => !parts.some((q, j) => j !== i && q.length > p.length && q.includes(p)));
  const tags = input.hashtags.map((t) => (t.startsWith("#") ? t : `#${t}`)).join(" ");
  return [unique.join("\n\n"), tags].filter(Boolean).join("\n\n");
}
