import type { BrandMark } from "./types";
import type { Part } from "./text";

export type Ctx = CanvasRenderingContext2D;
export const TAU = Math.PI * 2;

export const font = (weight: number, size: number, family: string, style = "normal") => `${style} ${weight} ${Math.round(size)}px "${family}"`;

export function rr(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  r = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function arrow(ctx: Ctx, x: number, y: number, color: string, len = 40, lw = 4) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x + len, y);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(x + len - 13, y - 12);
  ctx.lineTo(x + len, y);
  ctx.lineTo(x + len - 13, y + 12);
  ctx.stroke();
  ctx.restore();
}

/** Small deterministic random numbers, so a design looks the same every time it's drawn. */
export function rng(seed: number) {
  return () => {
    seed |= 0;
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Letter-spaced single line. */
export function spaced(ctx: Ctx, text: string, x: number, y: number, f: string, color: string, spacing: number, align: CanvasTextAlign = "left") {
  ctx.save();
  ctx.font = f;
  ctx.fillStyle = color;
  ctx.letterSpacing = `${spacing}px`;
  ctx.textAlign = align;
  ctx.fillText(text, x, y);
  ctx.restore();
}

/** Width of a letter-spaced line. */
export function spacedWidth(ctx: Ctx, text: string, f: string, spacing: number) {
  ctx.save();
  ctx.font = f;
  ctx.letterSpacing = `${spacing}px`;
  const w = ctx.measureText(text).width;
  ctx.restore();
  return w;
}

/** Shortens text with an ellipsis until it fits `maxW`. */
export function clip(ctx: Ctx, text: string, f: string, maxW: number, spacing = 0) {
  if (spacedWidth(ctx, text, f, spacing) <= maxW) return text;
  let t = text;
  while (t.length > 1 && spacedWidth(ctx, `${t}…`, f, spacing) > maxW) t = t.slice(0, -1);
  return `${t.trimEnd()}…`;
}

/** The largest font size (max..min) at which one line fits `maxW`. */
export function shrinkFont(ctx: Ctx, text: string, make: (size: number) => string, max: number, min: number, maxW: number, spacing = 0): string {
  for (let s = max; s > min; s--) if (spacedWidth(ctx, text, make(s), spacing) <= maxW) return make(s);
  return make(min);
}

/** The square badge with the brand's initials, plus the name beside it when `wordColor` is set. */
export function badge(ctx: Ctx, brand: BrandMark, x: number, y: number, opts: { size?: number; wordColor?: string; fallback: string; maxWord?: number }) {
  const size = opts.size ?? 56;
  const letters = (brand.initials || "•").slice(0, 3);
  ctx.save();
  rr(ctx, x, y, size, size, size * 0.2);
  ctx.fillStyle = brand.color || opts.fallback;
  ctx.fill();
  ctx.fillStyle = "#ffffff";
  ctx.font = font(800, size * (letters.length > 2 ? 0.36 : 0.48), "Inter");
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(letters, x + size / 2, y + size / 2 + 1);
  if (opts.wordColor && brand.name) {
    const f = font(800, size * 0.47, "Inter");
    const word = clip(ctx, brand.name.toUpperCase(), f, opts.maxWord ?? 560, 5);
    ctx.textAlign = "left";
    ctx.letterSpacing = "5px";
    ctx.fillStyle = opts.wordColor;
    ctx.font = f;
    ctx.fillText(word, x + size + 20, y + size / 2 + 1);
  }
  ctx.restore();
}

export const handleText = (b: BrandMark) => (b.handle ? `@${b.handle}` : b.name);
export const followText = (b: BrandMark) => (b.handle ? `Follow @${b.handle}` : b.site ? `Visit ${b.site}` : `Follow ${b.name || "us"}`);

export type FooterRight = "swipe" | "site" | "none";

/** Handle on the left; "Swipe" (or the website) on the right. */
export function footer(
  ctx: Ctx,
  brand: BrandMark,
  L: number,
  R: number,
  right: FooterRight,
  o: { handleFont: string; handleColor: string; rightFont: string; rightColor: string; siteColor?: string; arrowColor?: string; handleSpacing?: number; rightSpacing?: number; swipe?: string; y?: number },
) {
  const y = o.y ?? 1290;
  ctx.save();
  ctx.textBaseline = "middle";
  const left = handleText(brand);
  if (left) spaced(ctx, clip(ctx, left, o.handleFont, 560, o.handleSpacing ?? 0), L, y, o.handleFont, o.handleColor, o.handleSpacing ?? 0);
  if (right === "site" && brand.site && left !== brand.site) {
    spaced(ctx, clip(ctx, brand.site, o.rightFont, 320, o.rightSpacing ?? 0), R, y, o.rightFont, o.siteColor ?? o.rightColor, o.rightSpacing ?? 0, "right");
  } else if (right === "swipe") {
    spaced(ctx, o.swipe ?? "Swipe", R - 58, y, o.rightFont, o.rightColor, o.rightSpacing ?? 0, "right");
    arrow(ctx, R - 40, y, o.arrowColor ?? o.rightColor);
  }
  ctx.restore();
}

export type ButtonStyle = {
  font: string;
  h?: number;
  pad?: number;
  r?: number;
  fill?: string;
  stroke?: string;
  lw?: number;
  color: string;
  arrow?: string;
  alw?: number;
  spacing?: number;
  glow?: string;
};

/** Pill or box button with a label and an arrow; returns its width. */
export function button(ctx: Ctx, x: number, y: number, label: string, o: ButtonStyle) {
  const h = o.h ?? 92;
  const pad = o.pad ?? 42;
  const gap = 22;
  const al = 36;
  const maxText = 1080 - 2 * x - 2 * pad - gap - al;
  ctx.save();
  ctx.font = o.font;
  ctx.letterSpacing = `${o.spacing ?? 0}px`;
  const text = clip(ctx, label, o.font, maxText, o.spacing ?? 0);
  const tw = ctx.measureText(text).width;
  const w = pad + tw + gap + al + pad;
  if (o.glow) {
    ctx.shadowColor = o.glow;
    ctx.shadowBlur = 26;
  }
  rr(ctx, x, y, w, h, o.r ?? h / 2);
  if (o.fill) {
    ctx.fillStyle = o.fill;
    ctx.fill();
  }
  if (o.stroke) {
    ctx.strokeStyle = o.stroke;
    ctx.lineWidth = o.lw ?? 3;
    ctx.stroke();
  }
  ctx.shadowBlur = 0;
  ctx.shadowColor = "transparent";
  ctx.fillStyle = o.color;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + pad, y + h / 2 + 2);
  ctx.restore();
  arrow(ctx, x + pad + tw + gap, y + h / 2, o.arrow ?? o.color, al, o.alw ?? 4);
  return w;
}

export type ChipStyle = { font: string; h: number; pad: number; gap: number; r: number; color: string; fill?: string; stroke?: string; lw?: number; spacing?: number; upper?: boolean; glow?: string };

/** Tags as a wrapping row of pills; `align` "center" centres each row on `x`. */
export function chipsPart(ctx: Ctx, tags: string[], x: number, maxW: number, s: ChipStyle, gap: number, align: "left" | "center" = "left"): Part | null {
  const list = tags.map((t) => t.trim()).filter(Boolean).slice(0, 6).map((t) => (s.upper ? t.toUpperCase() : t));
  if (!list.length) return null;
  const widths = list.map((t) => Math.min(maxW, spacedWidth(ctx, t, s.font, s.spacing ?? 0) + 2 * s.pad));
  const rows: number[][] = [[]];
  let rowW = 0;
  widths.forEach((w, i) => {
    if (rowW && rowW + s.gap + w > maxW) {
      rows.push([]);
      rowW = 0;
    }
    rows[rows.length - 1]!.push(i);
    rowW += (rowW ? s.gap : 0) + w;
  });
  return {
    gap,
    h: rows.length * s.h + (rows.length - 1) * s.gap,
    draw: (top) =>
      rows.forEach((row, ri) => {
        const total = row.reduce((sum, i) => sum + widths[i]!, 0) + s.gap * (row.length - 1);
        let cx = align === "center" ? x - total / 2 : x;
        const y = top + ri * (s.h + s.gap);
        for (const i of row) {
          ctx.save();
          if (s.glow) {
            ctx.shadowColor = s.glow;
            ctx.shadowBlur = 18;
          }
          rr(ctx, cx, y, widths[i]!, s.h, s.r);
          if (s.fill) {
            ctx.fillStyle = s.fill;
            ctx.fill();
          }
          if (s.stroke) {
            ctx.strokeStyle = s.stroke;
            ctx.lineWidth = s.lw ?? 3;
            ctx.stroke();
          }
          ctx.restore();
          ctx.save();
          ctx.textBaseline = "middle";
          spaced(ctx, clip(ctx, list[i]!, s.font, widths[i]! - 2 * s.pad, s.spacing ?? 0), cx + s.pad, y + s.h / 2 + 2, s.font, s.color, s.spacing ?? 0);
          ctx.restore();
          cx += widths[i]! + s.gap;
        }
      }),
  };
}

/** Draws an image so it covers the whole box (cropping what doesn't fit), optionally zoomed for motion. */
export function coverImage(ctx: Ctx, img: CanvasImageSource & { width: number; height: number }, x: number, y: number, w: number, h: number, zoom = 1, panX = 0, panY = 0) {
  const iw = (img as HTMLImageElement).naturalWidth || img.width;
  const ih = (img as HTMLImageElement).naturalHeight || img.height;
  if (!iw || !ih) return;
  const scale = Math.max(w / iw, h / ih) * zoom;
  const dw = iw * scale;
  const dh = ih * scale;
  ctx.drawImage(img, x + (w - dw) / 2 + panX * (dw - w) / 2, y + (h - dh) / 2 + panY * (dh - h) / 2, dw, dh);
}
