import { IG_LIMITS } from "@/lib/integrations/instagram-parse";
import { MAX_ITEMS, type BrandMark, type Design, type DesignMode, type Slide, type SlideKind, type StyleId } from "./types";

/**
 * Each style's name, for alt text. Kept here rather than read from STYLES, so this file doesn't load
 * the drawing code: the post editor uses its helpers too. A test checks they match the style picker.
 */
const STYLE_NAMES: Record<StyleId, string> = {
  notebook: "Notebook",
  blueprint: "Blueprint",
  poster: "Event poster",
  chat: "Chat",
  mint: "Fresh mint",
  app: "Clean app",
  neon: "Neon",
};

export const KIND_LABELS: Record<SlideKind, { label: string; hint: string }> = {
  cover: { label: "Title slide", hint: "A big headline to stop the scroll" },
  list: { label: "Points", hint: "Up to 5 short points" },
  statement: { label: "Big message", hint: "One idea with a sentence to back it up" },
  cta: { label: "Ending", hint: "What people should do next" },
  photo: { label: "Photo + words", hint: "One of your photos with a few words on it" },
};

export function emptySlide(kind: SlideKind = "cover"): Slide {
  return { kind, kicker: "", title: "", highlight: "", sub: "", items: kind === "list" ? [{ text: "", detail: "" }, { text: "", detail: "" }, { text: "", detail: "" }] : [], tags: [], note: "", mediaId: "" };
}

/** A sensible set of slides to start from. */
export function starterSlides(mode: DesignMode, photo = false): Slide[] {
  if (photo) return mode === "single" ? [emptySlide("photo")] : [emptySlide("photo"), emptySlide("photo"), emptySlide("photo")];
  if (mode === "single") return [emptySlide("cover")];
  return [emptySlide("cover"), emptySlide("list"), emptySlide("statement"), emptySlide("cta")];
}

/** Example words shown in the preview while a field is still empty (never saved). */
const SAMPLE: Record<SlideKind, Partial<Slide>> = {
  cover: { kicker: "Your label", title: "Your headline goes here", highlight: "headline", sub: "A short line that explains it." },
  list: { title: "Three things to know", highlight: "Three things", items: [{ text: "First point", detail: "" }, { text: "Second point", detail: "" }, { text: "Third point", detail: "" }] },
  statement: { title: "One big message", highlight: "big", sub: "A sentence or two that backs it up." },
  cta: { title: "Ready to start?", highlight: "start?", sub: "Tell people what to do next." },
  photo: { title: "Words on your photo", highlight: "photo" },
};

const has = (s: string) => s.trim().length > 0;

/** The design with example words in empty slides, for the live preview. */
export function withSamples(design: Design): Design {
  return {
    ...design,
    slides: design.slides.map((s) => {
      const sample = SAMPLE[s.kind];
      const empty = !has(s.title) && !s.items.some((i) => has(i.text)) && !has(s.sub) && !has(s.kicker);
      if (!empty) return s;
      return { ...s, kicker: sample.kicker ?? "", title: sample.title ?? "", highlight: sample.highlight ?? "", sub: sample.sub ?? "", items: s.kind === "list" ? (sample.items ?? []) : s.items };
    }),
  };
}

/** Problems that stop a design being saved, in plain words. */
export function designProblems(design: Design): string[] {
  const out: string[] = [];
  if (!design.slides.length) out.push("Add at least one slide.");
  if (design.mode === "carousel" && design.slides.length < 2) out.push("A carousel needs at least 2 slides.");
  design.slides.forEach((s, i) => {
    const n = design.slides.length > 1 ? `Slide ${i + 1}` : "Your design";
    if (s.kind === "photo") {
      if (!s.mediaId) out.push(`${n} needs a photo.`);
    } else if (!has(s.title)) out.push(`${n} needs a headline.`);
    if (s.kind === "list" && !s.items.some((it) => has(it.text))) out.push(`${n} needs at least one point.`);
  });
  return out;
}

/**
 * The most photos or videos one post can have: Instagram's carousel limit, which the post form
 * (contentSchema's mediaAssetIds) uses for every platform.
 */
export const POST_MEDIA_LIMIT = IG_LIMITS.carouselItems;

/** How many files saving a design makes: one image per slide, or one video. */
export const designFileCount = (design: Pick<Design, "mode" | "slides">) => (design.mode === "video" ? 1 : design.slides.length);

const noRoom = (has: number, adds: number, made: "photo" | "video") =>
  `A post can have up to ${POST_MEDIA_LIMIT} photos or videos. This one has ${has} and your ${made === "video" ? "video" : "design"} adds ${adds}`;

/**
 * For the maker, before saving: why a design can't go after the files a post already has, or null
 * when it fits. Saving would upload it and then find no room on the post.
 */
export function noRoomOnPost(has: number, adds: number, made: "photo" | "video"): string | null {
  if (has + adds <= POST_MEDIA_LIMIT) return null;
  const room = POST_MEDIA_LIMIT - has;
  const fix = room > 0 ? `Use ${room === 1 ? "1 slide" : `up to ${room} slides`}, or choose Replace them.` : "Choose Replace them, or remove some files from the post first.";
  return `${noRoom(has, adds, made)}. ${fix}`;
}

export type DesignOnPost = { ok: true; ids: string[] } | { ok: false; has: number; adds: number };

/**
 * A post's files with a design's files put on it, in their place or after them. Nothing is ever
 * left off: when the design doesn't fit after the files already there, the post keeps its own files
 * and the counts say why (the design's files are already in the media library).
 */
export function addDesignToMedia(current: string[], design: string[], replace: boolean): DesignOnPost {
  const ids = [...(replace ? [] : current.filter((id) => !design.includes(id))), ...design];
  return ids.length <= POST_MEDIA_LIMIT ? { ok: true, ids } : { ok: false, has: current.length, adds: design.length };
}

/** For the post, when a design made for it didn't fit: what happened and what to do. */
export function designNotAdded(has: number, adds: number, made: "photo" | "video"): string {
  const folder = made === "video" ? "Videos" : "Designs";
  return `${noRoom(has, adds, made)}, so it wasn't added. It's in your media library (${folder} folder): remove some files here, then pick it with Add your own.`;
}

/** Removes long dashes from AI-written words (house style), keeping the meaning with a comma. */
export function noLongDashes(text: string): string {
  return text
    .replace(/\s*[—–]\s*/g, ", ")
    .replace(/,\s*,/g, ",")
    .replace(/^,\s*/, "");
}

const STOP = new Set(["private", "pvt", "limited", "ltd", "inc", "llc", "llp", "co", "company", "the", "and", "&", "of", "technologies", "solutions", "services"]);

export function initialsFor(name: string): string {
  const words = name
    .split(/[\s._-]+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ""))
    .filter((w) => w && !STOP.has(w.toLowerCase()));
  if (!words.length) return "";
  if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase();
  return (words[0]![0]! + words[1]![0]!).toUpperCase();
}

export function siteFor(website: string): string {
  return website
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^www\./i, "")
    .replace(/\/+$/, "");
}

export function brandMarkFrom(p: { businessName: string; workspaceName: string; website: string; colors: string[]; handle: string }): BrandMark {
  const name = (p.businessName || p.workspaceName).trim();
  const color = p.colors.find((c) => /^#[0-9a-f]{6}$/i.test(c)) ?? "";
  return { name, initials: initialsFor(name), handle: p.handle.replace(/^@/, "").trim(), site: siteFor(p.website), color };
}

/** A plain description of the design for screen readers (the post's alt text). */
export function altTextFor(design: Design): string {
  const style = STYLE_NAMES[design.style];
  const describe = (s: Slide) => {
    const title = s.title.replace(/\s*\n\s*/g, " ").trim();
    const points = s.items.filter((i) => has(i.text)).map((i) => i.text.trim());
    if (s.kind === "list" && points.length) return `${title}: ${points.join(", ")}`;
    if (s.kind === "photo") return title ? `photo with the words ${title}` : "a photo";
    return title;
  };
  const n = design.slides.length;
  let text: string;
  if (design.mode === "video") text = `Short video in the ${style} style. ` + design.slides.map((s, i) => `Scene ${i + 1}: ${describe(s)}.`).join(" ");
  else if (n === 1) text = `Image in the ${style} style: ${describe(design.slides[0]!)}.`;
  else text = `${n}-slide carousel in the ${style} style. ` + design.slides.map((s, i) => `Slide ${i + 1}: ${describe(s)}.`).join(" ");
  text = text.replace(/\.\./g, ".").replace(/\?\./g, "?").replace(/!\./g, "!");
  return text.length > 480 ? `${text.slice(0, 477).trimEnd()}…` : text;
}

/** A short title for the post and the file names. */
export function designTitle(design: Design): string {
  const first = design.slides.find((s) => has(s.title))?.title.replace(/\s*\n\s*/g, " ").trim() ?? "";
  return first.slice(0, 80) || (design.mode === "video" ? "New video" : "New design");
}

export function fileBase(design: Design): string {
  const slug = designTitle(design)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
  return slug || (design.mode === "video" ? "video" : "design");
}

export function clampItems(items: Slide["items"]): Slide["items"] {
  return items.slice(0, MAX_ITEMS);
}
