/**
 * Shared types for the Photo and Video makers. Designs are drawn in the browser on a canvas
 * (lib/design/render.ts), so making a photo or a video costs nothing and needs no AI service.
 */

export const STYLE_IDS = ["notebook", "blueprint", "poster", "chat", "mint", "app", "neon"] as const;
export type StyleId = (typeof STYLE_IDS)[number];

export const SLIDE_KINDS = ["cover", "list", "statement", "cta", "photo"] as const;
export type SlideKind = (typeof SLIDE_KINDS)[number];

export type ListItem = { text: string; detail: string };

/**
 * One slide (or one scene of a video). Every slide keeps every field, so switching its kind never
 * loses what was typed; each kind draws only the fields it uses.
 */
export type Slide = {
  kind: SlideKind;
  /** Small label above the headline (cover). */
  kicker: string;
  /** The main words. Enter starts a new line. */
  title: string;
  /** Words from the title to colour, separated by commas. */
  highlight: string;
  /** A smaller line: under the headline (cover, ending, photo) or the body text (big message). */
  sub: string;
  /** Points for a list slide. */
  items: ListItem[];
  /** Short tags shown as pills on a big-message slide. */
  tags: string[];
  /** Handwritten note on a Notebook cover. */
  note: string;
  /** Media library image behind a photo slide. */
  mediaId: string;
};

/** Who the design is for: shown as the badge, the name, the handle and the website. */
export type BrandMark = {
  name: string;
  /** One to three letters for the square badge. */
  initials: string;
  /** Social handle without the @. */
  handle: string;
  /** Website without https://. */
  site: string;
  /** Badge colour (#rrggbb). Empty uses the style's own colour. */
  color: string;
};

/** "portrait" is a 4:5 feed post (1080×1350); "story" is 9:16 for Reels and Stories (1080×1920). */
export type DesignSize = "portrait" | "story";

/** single: one photo · carousel: swipeable slides · video: scenes of a video. */
export type DesignMode = "single" | "carousel" | "video";

export type Design = {
  style: StyleId;
  mode: DesignMode;
  size: DesignSize;
  slides: Slide[];
  brand: BrandMark;
};

export const WIDTH = 1080;
/** Every design is laid out on a 1080×1350 page; a story adds background above and below it. */
export const PAGE_HEIGHT = 1350;

export function canvasHeight(size: DesignSize): number {
  return size === "story" ? 1920 : PAGE_HEIGHT;
}

export const MAX_SLIDES = 10;
export const MAX_ITEMS = 5;
