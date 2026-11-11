/**
 * Canvas text layout for the design styles: highlight words, wrap to a width, pick the largest size
 * that fits, balance the lines so no word sits alone, then draw.
 */

/** The canvas calls the text engine needs (a CanvasRenderingContext2D, or a fake in tests). */
export type TextCtx = {
  font: string;
  textAlign: CanvasTextAlign;
  textBaseline: CanvasTextBaseline;
  fillStyle: string | CanvasGradient | CanvasPattern;
  shadowColor: string;
  shadowBlur: number;
  measureText(text: string): { width: number };
  fillText(text: string, x: number, y: number): void;
  save(): void;
  restore(): void;
};

/** Fonts for one text block. `accent` draws highlighted words; `tight` pulls commas and full stops in. */
export type FontSet = { base: string; accent?: string; upper?: boolean; tight?: number; size: number };
export type FontMaker = (size: number) => Omit<FontSet, "size">;

type Word = { w: string; a: boolean };
type Piece = Word | { br: true };
export type Token = Word & { width: number };
export type Line = { tokens: Token[]; width: number; space: number };
export type Block = { size: number; f: FontSet; lines: Line[]; lh: number };

const norm = (w: string) => w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

/** Splits text into words and line breaks, marking the words that belong to a highlighted phrase. */
export function markWords(text: string, highlight: string, upper = false): Piece[] {
  const phrases = highlight
    .split(/[,\n]/)
    .map((p) => p.split(/\s+/).map(norm).filter(Boolean))
    .filter((p) => p.length > 0);
  const out: Piece[] = [];
  const words: Word[] = [];
  text.split("\n").forEach((para, i) => {
    if (i > 0) out.push({ br: true });
    for (const raw of para.split(/\s+/).filter(Boolean)) {
      const word = { w: upper ? raw.toUpperCase() : raw, a: false };
      words.push(word);
      out.push(word);
    }
  });
  const keys = words.map((w) => norm(w.w));
  for (const phrase of phrases) {
    for (let i = 0; i + phrase.length <= keys.length; i++) {
      if (phrase.every((p, j) => keys[i + j] === p)) for (let j = 0; j < phrase.length; j++) words[i + j]!.a = true;
    }
  }
  return out;
}

const fontOf = (t: Word, f: FontSet) => (t.a && f.accent ? f.accent : f.base);
const tightOf = (t: Word, f: FontSet) => (f.tight && /[,.]$/.test(t.w) ? f.size * f.tight : 0);

export function layout(ctx: TextCtx, pieces: Piece[], maxW: number, f: FontSet): Line[] {
  ctx.font = f.base;
  const space = ctx.measureText(" ").width;
  const lines: Token[][] = [[]];
  let width = 0;
  for (const p of pieces) {
    if ("br" in p) {
      lines.push([]);
      width = 0;
      continue;
    }
    ctx.font = fontOf(p, f);
    const t: Token = { ...p, width: ctx.measureText(p.w).width - tightOf(p, f) };
    const cur = lines[lines.length - 1]!;
    if (cur.length && width + space + t.width > maxW) {
      lines.push([t]);
      width = t.width;
    } else {
      width += (cur.length ? space : 0) + t.width;
      cur.push(t);
    }
  }
  return lines
    .filter((l) => l.length)
    .map((l) => ({ tokens: l, width: l.reduce((s, t) => s + t.width, 0) + space * (l.length - 1), space }));
}

export type FitOptions = { lh?: number; maxH?: number; balance?: boolean; highlight?: string };

/**
 * The largest size from `max` down to `min` where the text fits `maxLines` lines (and `maxH` pixels).
 * Text with its own line breaks first tries to keep exactly those lines. The lines are then balanced.
 */
export function fit(ctx: TextCtx, text: string, mk: FontMaker, max: number, min: number, maxW: number, maxLines: number, o: FitOptions = {}): Block {
  const lhf = o.lh ?? 1.1;
  const tall = (s: number, n: number) => !!o.maxH && s * (1 + (n - 1) * lhf) > o.maxH;
  const at = (s: number) => {
    const f: FontSet = { ...mk(s), size: s };
    const pieces = markWords(text, o.highlight ?? "", f.upper);
    return { size: s, f, pieces, lines: layout(ctx, pieces, maxW, f) };
  };
  const hard = text.split("\n").length;
  let res: ReturnType<typeof at> | null = null;
  for (const limit of hard > 1 ? [hard, maxLines] : [maxLines]) {
    for (let s = max; s >= min && !res; s -= 2) {
      const r = at(s);
      if (r.lines.length <= limit && !tall(s, r.lines.length)) res = r;
    }
    if (res) break;
  }
  res ??= at(min);
  if (o.balance !== false && res.lines.length > 1) {
    const n = res.lines.length;
    let lo = maxW * 0.35;
    let hi = maxW;
    for (let k = 0; k < 16; k++) {
      const mid = (lo + hi) / 2;
      if (layout(ctx, res.pieces, mid, res.f).length <= n) hi = mid;
      else lo = mid;
    }
    res.lines = layout(ctx, res.pieces, Math.ceil(hi) + 1, res.f);
  }
  return { size: res.size, f: res.f, lines: res.lines, lh: res.size * lhf };
}

export type DrawOptions = {
  color: string;
  accent?: string;
  align?: "left" | "center" | "right";
  /** Paints behind a highlighted word (e.g. a dark box). */
  accentBox?: (ctx: TextCtx, x: number, baseline: number, width: number, size: number) => void;
  /** Glow colour for highlighted words. */
  glow?: string;
  glowBlur?: number;
};

/** Draws a block; `y` is the first baseline. */
export function draw(ctx: TextCtx, block: Block, x: number, y: number, o: DrawOptions) {
  const { lines, f, size, lh } = block;
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  lines.forEach((line, i) => {
    let cx = o.align === "center" ? x - line.width / 2 : o.align === "right" ? x - line.width : x;
    const by = y + i * lh;
    for (const t of line.tokens) {
      ctx.font = fontOf(t, f);
      if (t.a && o.accentBox) o.accentBox(ctx, cx, by, t.width, size);
      ctx.save();
      if (o.glow && t.a) {
        ctx.shadowColor = o.glow;
        ctx.shadowBlur = o.glowBlur ?? 24;
      }
      ctx.fillStyle = t.a ? (o.accent ?? o.color) : o.color;
      const tight = tightOf(t, f);
      if (tight) {
        const body = t.w.slice(0, -1);
        ctx.fillText(body, cx, by);
        ctx.fillText(t.w.slice(-1), cx + ctx.measureText(body).width - tight, by);
      } else ctx.fillText(t.w, cx, by);
      ctx.restore();
      cx += t.width + line.space;
    }
  });
}

const ASC = 0.76;
const DESC = 0.24;

/** Height from the top of the first line to just below the last line. */
export const blockH = (b: Block) => b.size * (ASC + DESC) + (b.lines.length - 1) * b.lh;

/** Draws a block with its top edge at `top`; returns the bottom edge. */
export function put(ctx: TextCtx, b: Block, x: number, top: number, o: DrawOptions): number {
  draw(ctx, b, x, top + b.size * ASC, o);
  return top + blockH(b);
}

/**
 * One piece of a vertical stack: its height, the gap above it and how to draw it at a given top.
 * `minH` / `minGap` say how far `squeeze` may shrink it when the stack doesn't fit.
 */
export type Part = { h: number; gap: number; draw: (top: number) => void; minH?: number; minGap?: number };

/**
 * Shrinks a stack to fit `room`: gaps first (down to minGap, or 40% of the gap), then the parts that
 * allow it (down to minH). Parts read their own `h` when drawn, so cards resize with it.
 */
export function squeeze(parts: Part[], room: number) {
  let over = partsHeight(parts) - room;
  if (over <= 0) return;
  const rest = parts.slice(1);
  const gapSlack = rest.reduce((s, p) => s + Math.max(0, p.gap - (p.minGap ?? p.gap * 0.4)), 0);
  if (gapSlack > 0) {
    const k = Math.min(1, over / gapSlack);
    for (const p of rest) p.gap -= Math.max(0, p.gap - (p.minGap ?? p.gap * 0.4)) * k;
    over -= gapSlack * k;
  }
  if (over <= 0) return;
  const hSlack = parts.reduce((s, p) => s + Math.max(0, p.h - (p.minH ?? p.h)), 0);
  if (hSlack > 0) {
    const k = Math.min(1, over / hSlack);
    for (const p of parts) p.h -= Math.max(0, p.h - (p.minH ?? p.h)) * k;
  }
}

export const textPart = (ctx: TextCtx, b: Block, x: number, o: DrawOptions, gap = 0): Part => ({
  gap,
  h: blockH(b),
  draw: (top) => draw(ctx, b, x, top + b.size * ASC, o),
});

export const partsHeight = (parts: Part[]) => parts.reduce((s, p, i) => s + p.h + (i ? p.gap : 0), 0);
/** Height including every gap, for working out how much room is left for a headline. */
export const partsSpace = (parts: Part[]) => parts.reduce((s, p) => s + p.h + p.gap, 0);

/** Stacks parts vertically, placed at `align` (0 top, 0.5 centre) within top..bottom. Returns the bottom edge. */
export function stack(parts: Part[], top: number, bottom: number, align = 0.5): number {
  let y = top + Math.max(0, (bottom - top - partsHeight(parts)) * align);
  parts.forEach((p, i) => {
    if (i) y += p.gap;
    p.draw(y);
    y += p.h;
  });
  return y;
}
