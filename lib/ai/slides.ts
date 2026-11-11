import { z } from "zod/v4";
import type { BrandContext } from "@/lib/ai/generate";
import { emptySlide, noLongDashes } from "@/lib/design/slides";
import { MAX_ITEMS, type DesignMode, type Slide } from "@/lib/design/types";

/** What the AI returns for a design: the words for each slide (no layout). */
export const slidesSchema = z.object({
  slides: z.array(
    z.object({
      kind: z.enum(["cover", "list", "statement", "cta"]),
      kicker: z.string(),
      title: z.string(),
      highlight: z.string(),
      sub: z.string(),
      items: z.array(z.object({ text: z.string(), detail: z.string() })),
      tags: z.array(z.string()),
    }),
  ),
});
export type AiSlides = z.infer<typeof slidesSchema>;

export const SLIDES_SYSTEM = `You write the words for a branded social media design for a small business: one image, a swipeable carousel, or the scenes of a short video. A designer places your words on the slides.

Rules you must follow:
- Use only facts from the topic and the brand profile. Never invent prices, discounts, dates, times, statistics, results, awards, reviews, quotes or customer names. If the topic gives no such fact, write without one.
- Keep every slide short and easy to read on a phone:
  - kicker: a label of 1 to 4 words, or "".
  - title: at most 8 words.
  - sub: one short sentence of at most 16 words, or "".
  - items (list slides only): 3 to 5 points of at most 6 words; detail is at most 10 words or "".
  - tags (statement slides only): 0 to 3 tags of 1 or 2 words.
- highlight: 1 to 3 consecutive words copied exactly from that slide's title, for the designer to colour.
- Never use em dashes or en dashes. Use commas or full stops instead.
- No hashtags, no emojis, no quotation marks around the title.
- Slide kinds: "cover" opens with the main headline; "list" gives points; "statement" makes one big point with a sentence in sub; "cta" closes by telling people what to do next (follow, visit, message, book).
- For a single image return exactly 1 slide of kind "cover".
- For a carousel or a video return exactly the number of slides asked for: the first is "cover", the last is "cta", the ones between are "list" or "statement" (use both when there are three or more between).
- Leave unused fields as "" or [].`;

const describeMode = (mode: DesignMode) => (mode === "single" ? "a single image" : mode === "carousel" ? "a carousel" : "the scenes of a short video");

export function buildSlidesPrompt(brand: BrandContext, input: { topic: string; mode: DesignMode; count: number; language: string }) {
  const lines = [
    `<brand>`,
    `Business: ${brand.businessName || "(not set)"}${brand.category ? `, ${brand.category}` : ""}`,
    brand.location && `Location: ${brand.location}`,
    brand.audienceDescription && `Audience: ${brand.audienceDescription}`,
    brand.productsServices.length > 0 && `Products/services: ${brand.productsServices.join("; ")}`,
    brand.differentiators && `What makes it different: ${brand.differentiators}`,
    brand.offers && `Current offers: ${brand.offers}`,
    brand.avoidTerms.length > 0 && `Never use these words: ${brand.avoidTerms.join(", ")}`,
    brand.complianceNotes && `Compliance notes: ${brand.complianceNotes}`,
    `</brand>`,
    ``,
    `Write ${describeMode(input.mode)}${input.mode === "single" ? "" : ` of exactly ${input.count} slides`} in ${input.language}.`,
    `Topic: ${input.topic}`,
  ];
  return lines.filter((l) => l !== false && l !== "" && l !== undefined && l !== null).join("\n");
}

const words = (s: string, max: number) => s.split(/\s+/).filter(Boolean).slice(0, max).join(" ");
const tidy = (s: string) => noLongDashes(s.replace(/[“”"]/g, "").replace(/#\w+/g, "").replace(/\s+/g, " ").trim());

/** Turns the AI's answer into editor slides: trimmed, without long dashes, with a valid order. */
export function toEditorSlides(ai: AiSlides, mode: DesignMode, count: number): Slide[] {
  const want = mode === "single" ? 1 : Math.max(2, count);
  let slides = ai.slides.slice(0, want).map((s) => {
    const title = words(tidy(s.title), 12);
    // Keep the highlight only if it really is in the title.
    const hl = tidy(s.highlight);
    const highlight = hl && title.toLowerCase().includes(hl.toLowerCase()) ? hl : "";
    return {
      ...emptySlide(s.kind),
      kicker: words(tidy(s.kicker), 5),
      title,
      highlight,
      sub: words(tidy(s.sub), 24),
      items: s.kind === "list" ? s.items.slice(0, MAX_ITEMS).map((i) => ({ text: words(tidy(i.text), 8), detail: words(tidy(i.detail), 14) })).filter((i) => i.text) : [],
      tags: s.kind === "statement" ? s.tags.map((t) => words(tidy(t), 3)).filter(Boolean).slice(0, 3) : [],
    } satisfies Slide;
  });
  slides = slides.filter((s) => s.title);
  if (!slides.length) return [];
  if (mode === "single") return [{ ...slides[0]!, kind: "cover", items: [], tags: [] }];
  slides[0] = { ...slides[0]!, kind: "cover" };
  if (slides.length > 1) slides[slides.length - 1] = { ...slides[slides.length - 1]!, kind: "cta" };
  // A list slide the AI left without points becomes a big message.
  return slides.map((s) => (s.kind === "list" && !s.items.length ? { ...s, kind: "statement" } : s));
}
