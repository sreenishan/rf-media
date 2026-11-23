import { STYLES, type Frame, type SlideInfo, type StyleDef } from "./styles";
import { badge, coverImage, footer, font, spaced, TAU, type Ctx } from "./draw";
import { fit, stack, textPart, type Part } from "./text";
import { PAGE_HEIGHT, WIDTH, canvasHeight, type Design, type Slide } from "./types";

/** Images for photo slides, keyed by media id. */
export type Images = Map<string, CanvasImageSource & { width: number; height: number }>;

export type RenderOptions = {
  images?: Images;
  /**
   * "back": background, badge and footer · "front": the words and pictures · "all": both.
   * Videos split "back" further: "bg" (the background alone, which moves) and "chrome" (badge and footer, which stay still).
   */
  layer?: "all" | "back" | "front" | "bg" | "chrome";
  /** Zoom on a photo slide's picture (video motion). */
  photoZoom?: number;
  photoPan?: { x: number; y: number };
};

export function frameFor(design: Pick<Design, "size">): Frame & { width: number } {
  const height = canvasHeight(design.size);
  return { width: WIDTH, height, offsetY: (height - PAGE_HEIGHT) / 2 };
}

const has = (s: string) => s.trim().length > 0;

/** Drops empty points and tags so half-typed slides still draw cleanly. */
export function cleanSlide(s: Slide): Slide {
  return {
    ...s,
    items: s.items.filter((it) => has(it.text)).map((it) => ({ text: it.text.trim(), detail: it.detail.trim() })),
    tags: s.tags.map((t) => t.trim()).filter(Boolean),
  };
}

/** What a slide needs to know about the design around it (numbering, footer, labels). */
export function slideInfo(design: Design, index: number): SlideInfo {
  const n = design.slides.length;
  const carousel = design.mode === "carousel" && n > 1;
  const last = index === n - 1;
  const titles = design.slides.map((s) => s.title).join(" ");
  const first = design.slides[0]?.title ?? "";
  // "5 tips…" spread over two list slides numbers them 1 to 5; separate lists each start at 1.
  const points = (s: Slide) => (s.kind === "list" ? s.items.filter((it) => has(it.text)).length : 0);
  const promised = Number(/^\s*(\d+)\b/.exec(first)?.[1] ?? 0);
  const continues = promised > 0 && promised === design.slides.reduce((sum, s) => sum + points(s), 0);
  let listStart = 1;
  if (continues) for (let i = 0; i < index; i++) listStart += points(design.slides[i]!);
  const itemWord = /\btips?\b/i.test(first) ? "TIP" : /\bsteps?\b/i.test(first) ? "STEP" : /\breasons?\b/i.test(first) ? "REASON" : /\bways?\b/i.test(first) ? "WAY" : "";
  const year = /\b(19|20)\d{2}\b/.exec(titles)?.[0];
  return {
    index,
    count: n,
    counter: carousel,
    right: carousel && !last ? "swipe" : "site",
    brand: design.brand,
    label: design.slides.find((s) => has(s.kicker))?.kicker.trim() ?? "",
    listStart,
    itemWord,
    code: year ?? (design.brand.initials || "NEW"),
  };
}

function photoBack(ctx: Ctx, style: StyleDef, slide: Slide, info: SlideInfo, frame: Frame, o: RenderOptions) {
  const img = slide.mediaId ? o.images?.get(slide.mediaId) : undefined;
  if (img) coverImage(ctx, img, 0, 0, WIDTH, frame.height, o.photoZoom ?? 1, o.photoPan?.x ?? 0, o.photoPan?.y ?? 0);
  else {
    style.bg(ctx, info, frame);
    ctx.fillStyle = "rgba(0,0,0,0.35)";
    ctx.fillRect(0, 0, WIDTH, frame.height);
    const cy = frame.offsetY + 560;
    ctx.save();
    ctx.strokeStyle = "rgba(255,255,255,0.85)";
    ctx.lineWidth = 6;
    ctx.lineJoin = "round";
    ctx.strokeRect(WIDTH / 2 - 90, cy - 70, 180, 140);
    ctx.beginPath();
    ctx.moveTo(WIDTH / 2 - 70, cy + 50);
    ctx.lineTo(WIDTH / 2 - 15, cy - 10);
    ctx.lineTo(WIDTH / 2 + 20, cy + 25);
    ctx.lineTo(WIDTH / 2 + 40, cy + 5);
    ctx.lineTo(WIDTH / 2 + 70, cy + 50);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(WIDTH / 2 + 40, cy - 30, 14, 0, TAU);
    ctx.stroke();
    ctx.fillStyle = "#ffffff";
    ctx.font = font(700, 40, "Inter");
    ctx.textAlign = "center";
    ctx.fillText("Choose a photo", WIDTH / 2, cy + 140);
    ctx.restore();
  }
  const top = ctx.createLinearGradient(0, 0, 0, frame.offsetY + 340);
  top.addColorStop(0, "rgba(0,0,0,0.5)");
  top.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = top;
  ctx.fillRect(0, 0, WIDTH, frame.offsetY + 340);
  const bottom = ctx.createLinearGradient(0, frame.offsetY + 560, 0, frame.height);
  bottom.addColorStop(0, "rgba(0,0,0,0)");
  bottom.addColorStop(1, "rgba(0,0,0,0.85)");
  ctx.fillStyle = bottom;
  ctx.fillRect(0, frame.offsetY + 560, WIDTH, frame.height - frame.offsetY - 560);
}

function photoChrome(ctx: Ctx, style: StyleDef, info: SlideInfo) {
  badge(ctx, info.brand, 84, 76, { wordColor: "#ffffff", fallback: style.photo.badge, maxWord: 560 });
  if (info.counter) spaced(ctx, `${String(info.index + 1).padStart(2, "0")} / ${String(info.count).padStart(2, "0")}`, WIDTH - 84, 112, font(700, 22, "Inter"), "rgba(255,255,255,0.9)", 2, "right");
  footer(ctx, info.brand, 84, WIDTH - 84, info.right, { handleFont: font(600, 24, "Inter"), handleColor: "rgba(255,255,255,0.9)", rightFont: font(800, 24, "Inter"), rightColor: "#ffffff", arrowColor: style.photo.accent });
}

function photoFront(ctx: Ctx, style: StyleDef, slide: Slide) {
  const L = 84;
  const maxW = WIDTH - 2 * L;
  const look = style.photo;
  const parts: Part[] = [];
  if (has(slide.kicker)) parts.push({ gap: 0, h: 30, draw: (top) => spaced(ctx, slide.kicker.toUpperCase(), L, top + 24, look.kicker, look.accent, 3) });
  if (has(slide.title)) {
    const t = fit(ctx, slide.title, look.head, 96, 52, maxW, 4, { lh: 1.08, highlight: slide.highlight });
    parts.push(textPart(ctx, t, L, { color: "#ffffff", accent: look.accent }, parts.length ? 24 : 0));
  }
  if (has(slide.sub)) parts.push(textPart(ctx, fit(ctx, slide.sub, (s) => ({ base: look.body(s) }), 36, 26, maxW, 3, { lh: 1.4 }), L, { color: "rgba(255,255,255,0.9)" }, parts.length ? 22 : 0));
  // Words sit low on the photo, above the footer, so faces and products stay visible.
  stack(parts, 560, 1206, 1);
}

/**
 * Draws one slide of a design onto `ctx` (sized 1080 × canvasHeight(design.size)).
 * Fonts must already be loaded (lib/design/fonts).
 */
export function renderSlide(ctx: Ctx, design: Design, index: number, o: RenderOptions = {}) {
  const style = STYLES[design.style];
  const raw = design.slides[index];
  if (!raw) return;
  const slide = cleanSlide(raw);
  const info = slideInfo(design, index);
  const frame = frameFor(design);
  const layer = o.layer ?? "all";
  ctx.save();
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  if (layer === "all" || layer === "back" || layer === "bg") {
    if (slide.kind === "photo") photoBack(ctx, style, slide, info, frame, o);
    else style.bg(ctx, info, frame);
  }
  if (layer === "all" || layer === "back" || layer === "chrome") {
    ctx.save();
    ctx.translate(0, frame.offsetY);
    if (slide.kind === "photo") photoChrome(ctx, style, info);
    else style.chrome(ctx, info);
    ctx.restore();
  }
  if (layer === "all" || layer === "front") {
    ctx.save();
    // A front layer is drawn on its own page-sized canvas; "all" places it on the page.
    if (layer === "all") ctx.translate(0, frame.offsetY);
    if (slide.kind === "photo") photoFront(ctx, style, slide);
    else style.content(ctx, slide, info);
    ctx.restore();
  }
  ctx.restore();
}

/** Renders a slide to a new canvas. */
export function slideCanvas(design: Design, index: number, o: RenderOptions = {}): HTMLCanvasElement {
  const { width, height } = frameFor(design);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  renderSlide(canvas.getContext("2d")!, design, index, o);
  return canvas;
}

/** JPEG files for every slide, named after the design. */
export async function slideFiles(design: Design, baseName: string, images?: Images): Promise<File[]> {
  const files: File[] = [];
  for (let i = 0; i < design.slides.length; i++) {
    const canvas = slideCanvas(design, i, { images });
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.92));
    if (!blob) throw new Error("Your browser couldn't save the image.");
    const suffix = design.slides.length > 1 ? `-${i + 1}` : "";
    files.push(new File([blob], `${baseName}${suffix}.jpg`, { type: "image/jpeg" }));
  }
  return files;
}

export { PAGE_HEIGHT, WIDTH };
