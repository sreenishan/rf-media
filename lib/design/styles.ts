/**
 * The seven design styles. Each draws on a 1080×1350 page: `bg` paints the whole canvas (a story is
 * taller), `chrome` adds the badge, counter and footer, `content` draws the slide itself. Keeping
 * them apart lets the video maker animate the words over a still background.
 */
import type { Slide, StyleId } from "./types";
import { WIDTH as W, PAGE_HEIGHT as H } from "./types";
import { TAU, arrow, badge, button, chipsPart, clip, followText, font, footer, rng, rr, shrinkFont, spaced, type ChipStyle, type Ctx, type FooterRight } from "./draw";
import { blockH, fit, put, squeeze, stack, textPart, partsHeight, partsSpace, type FontMaker, type Part, type DrawOptions } from "./text";
import type { BrandMark } from "./types";

export type SlideInfo = {
  index: number;
  count: number;
  /** Show "01 / 04" (carousels only). */
  counter: boolean;
  right: FooterRight;
  brand: BrandMark;
  /** A short label for the design (the first kicker), used by Blueprint's title block. */
  label: string;
  /** Number of the first point on a list slide, so numbering carries on across list slides. */
  listStart: number;
  /** "TIP", "STEP"… for numbered points, from the first headline; empty when none fits. */
  itemWord: string;
  /** A year or short code for Neon's chip. */
  code: string;
};

/** Canvas height and where the 1350px page starts on it (0 for a feed post, 285 for a story). */
export type Frame = { height: number; offsetY: number };

export type FontFile = { family: string; file: string; weight: number; style?: "italic" };

/** How words sit on a photo slide in this style. */
export type PhotoLook = { head: FontMaker; accent: string; kicker: string; body: (size: number) => string; badge: string; button: { font: string; fill: string; color: string; arrow: string } };

export type StyleDef = {
  id: StyleId;
  name: string;
  blurb: string;
  /** Background, text and accent colours for the style picker. */
  swatch: [string, string, string];
  fonts: FontFile[];
  bg: (ctx: Ctx, info: SlideInfo, frame: Frame) => void;
  chrome: (ctx: Ctx, info: SlideInfo) => void;
  content: (ctx: Ctx, slide: Slide, info: SlideInfo) => void;
  photo: PhotoLook;
};

const CT = 196;
const CB = 1228;
const counterText = (i: SlideInfo) => `${String(i.index + 1).padStart(2, "0")} / ${String(i.count).padStart(2, "0")}`;
const has = (s: string) => s.trim().length > 0;
/** "FOLLOW @handle" / "VISIT site": capitals for the verb only, so handles and sites stay as typed. */
const loudFollow = (b: BrandMark) => followText(b).replace(/^(Follow|Visit)/, (m) => m.toUpperCase());

function inter(w: number) {
  return (s: number) => ({ base: font(w, s, "Inter") });
}

// ---------------------------------------------------------------- 1. Notebook

const notebook: StyleDef = (() => {
  const C = { bg: "#f5f1e8", rule: "#e3dccd", ink: "#151515", body: "#3d3b37", muted: "#8a8478", red: "#d62828" };
  const L = 150;
  const R = W - 84;
  const serif = (s: number) => ({ base: font(400, s, "DM Serif Display"), accent: font(400, s, "DM Serif Display", "italic") });
  const chips: ChipStyle = { font: font(600, 32, "Inter"), h: 72, pad: 30, gap: 18, r: 36, color: C.ink, stroke: C.ink, lw: 3 };

  function sheets(ctx: Ctx, initials: string) {
    const page = (cx: number, cy: number, w: number, h: number, rot: number, lines: boolean) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(rot);
      ctx.shadowColor = "rgba(60,40,10,0.18)";
      ctx.shadowBlur = 26;
      ctx.shadowOffsetY = 10;
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(-w / 2, -h / 2, w, h);
      ctx.shadowColor = "transparent";
      ctx.strokeStyle = "#d9d2c3";
      ctx.lineWidth = 2;
      ctx.strokeRect(-w / 2, -h / 2, w, h);
      if (lines) {
        ctx.fillStyle = C.ink;
        ctx.fillRect(-w / 2 + 34, -h / 2 + 44, w * 0.42, 14);
        ctx.fillStyle = "#cfc8b8";
        for (let k = 0; k < 6; k++) ctx.fillRect(-w / 2 + 34, -h / 2 + 92 + k * 36, (k === 5 ? 0.45 : 0.78) * (w - 68), 10);
      }
      ctx.restore();
    };
    page(800, 1012, 280, 350, -0.14, false);
    page(796, 1006, 280, 350, 0.07, false);
    page(790, 1000, 280, 350, -0.03, true);
    ctx.save();
    ctx.translate(905, 1118);
    ctx.rotate(-0.22);
    ctx.strokeStyle = C.red;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(0, 0, 74, 0, TAU);
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, 61, 0, TAU);
    ctx.stroke();
    const letters = (initials || "•").slice(0, 3);
    ctx.fillStyle = C.red;
    ctx.font = font(400, letters.length > 2 ? 42 : 60, "DM Serif Display", "italic");
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(letters, 0, 4);
    ctx.restore();
  }

  function note(ctx: Ctx, text: string) {
    ctx.save();
    const f = font(400, 46, "DM Serif Display", "italic");
    ctx.fillStyle = C.red;
    ctx.font = f;
    ctx.fillText(clip(ctx, text, f, 460), L, 1000);
    ctx.strokeStyle = C.red;
    ctx.lineWidth = 3;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    const [sx, sy, cx, cy, ex, ey] = [L + 50, 1032, L + 110, 1150, 616, 1094];
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.quadraticCurveTo(cx, cy, ex, ey);
    ctx.stroke();
    const a = Math.atan2(ey - cy, ex - cx);
    ctx.beginPath();
    ctx.moveTo(ex - 20 * Math.cos(a - 0.5), ey - 20 * Math.sin(a - 0.5));
    ctx.lineTo(ex, ey);
    ctx.lineTo(ex - 20 * Math.cos(a + 0.5), ey - 20 * Math.sin(a + 0.5));
    ctx.stroke();
    ctx.restore();
  }

  return {
    id: "notebook",
    name: "Notebook",
    blurb: "Cream paper, serif headlines, red ink",
    swatch: [C.bg, C.ink, C.red],
    fonts: [
      ...[400, 500, 600, 700, 800].map((w) => ({ family: "Inter", file: `inter-${w}`, weight: w })),
      { family: "DM Serif Display", file: "dm-serif-display-400", weight: 400 },
      { family: "DM Serif Display", file: "dm-serif-display-400-italic", weight: 400, style: "italic" as const },
    ],
    bg(ctx, info, frame) {
      ctx.fillStyle = C.bg;
      ctx.fillRect(0, 0, W, frame.height);
      const r = rng(11 + info.index);
      ctx.fillStyle = "rgba(120,100,60,0.05)";
      for (let k = 0; k < 2400 * (frame.height / H); k++) ctx.fillRect(r() * W, r() * frame.height, 2, 2);
      ctx.strokeStyle = C.rule;
      ctx.lineWidth = 2;
      for (let y = 196; y < 1236; y += 58) {
        ctx.beginPath();
        ctx.moveTo(0, frame.offsetY + y);
        ctx.lineTo(W, frame.offsetY + y);
        ctx.stroke();
      }
      ctx.strokeStyle = "rgba(214,40,40,0.45)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(112, 0);
      ctx.lineTo(112, frame.height);
      ctx.stroke();
      ctx.fillStyle = "#e4dccb";
      const holes = [300, 675, 1050].map((y) => frame.offsetY + y);
      if (frame.offsetY > 0) holes.push(frame.offsetY - 75, frame.offsetY + H + 75);
      for (const y of holes) {
        ctx.beginPath();
        ctx.arc(56, y, 16, 0, TAU);
        ctx.fill();
      }
    },
    chrome(ctx, info) {
      badge(ctx, info.brand, L, 70, { wordColor: C.ink, fallback: C.red, maxWord: 520 });
      if (info.counter) spaced(ctx, counterText(info), R, 108, font(600, 22, "Inter"), C.muted, 2, "right");
      footer(ctx, info.brand, L, R, info.right, { handleFont: font(600, 24, "Inter"), handleColor: C.muted, rightFont: font(700, 24, "Inter"), rightColor: C.ink, arrowColor: C.red });
    },
    content(ctx, s, info) {
      const o: DrawOptions = { color: C.ink, accent: C.red };
      if (s.kind === "cover") {
        if (has(s.kicker)) spaced(ctx, clip(ctx, s.kicker.toUpperCase(), font(700, 24, "Inter"), R - L, 4), L, 250, font(700, 24, "Inter"), C.red, 4);
        const t = fit(ctx, s.title, serif, 124, 72, R - L, 4, { lh: 1.04, highlight: s.highlight });
        const y = put(ctx, t, L, 288, o);
        if (has(s.sub)) put(ctx, fit(ctx, s.sub, inter(500), 38, 28, 640, 3, { lh: 1.45 }), L, y + 30, { color: C.body });
        sheets(ctx, info.brand.initials);
        if (has(s.note)) note(ctx, s.note);
      } else if (s.kind === "list") {
        const parts: Part[] = [textPart(ctx, fit(ctx, s.title, serif, 84, 56, R - L, 3, { lh: 1.06, highlight: s.highlight }), L, o)];
        s.items.forEach((it, k) => {
          const tt = fit(ctx, it.text, inter(700), 40, 30, R - L - 130, 2, { lh: 1.2 });
          const d = has(it.detail) ? fit(ctx, it.detail, inter(400), 31, 24, R - L - 130, 3, { lh: 1.42 }) : null;
          const part: Part = {
            gap: k ? 72 : 80,
            minGap: k ? 36 : 48,
            h: Math.max(64, blockH(tt) + (d ? 10 + blockH(d) : 0)),
            draw: (top) => {
              if (k) {
                ctx.strokeStyle = C.ink;
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.moveTo(L, top - part.gap / 2);
                ctx.lineTo(R, top - part.gap / 2);
                ctx.stroke();
              }
              ctx.fillStyle = C.red;
              ctx.font = font(400, 72, "DM Serif Display", "italic");
              ctx.textAlign = "left";
              ctx.textBaseline = "alphabetic";
              ctx.fillText(String(info.listStart + k).padStart(2, "0"), L, top + 50);
              const ty = put(ctx, tt, L + 130, top, { color: C.ink });
              if (d) put(ctx, d, L + 130, ty + 10, { color: C.body });
            },
          };
          parts.push(part);
        });
        squeeze(parts, CB - CT);
        stack(parts, CT, CB, 0.46);
      } else if (s.kind === "statement") {
        const parts: Part[] = [textPart(ctx, fit(ctx, s.title, serif, 96, 60, R - L, 4, { lh: 1.05, highlight: s.highlight }), L, o)];
        const c = chipsPart(ctx, s.tags, L, R - L, chips, 60);
        if (c) parts.push(c);
        if (has(s.sub)) parts.push(textPart(ctx, fit(ctx, s.sub, inter(500), 40, 28, R - L, 5, { lh: 1.5 }), L, { color: C.body }, 56));
        stack(parts, CT, CB, 0.46);
      } else {
        const rest: Part[] = [];
        if (has(s.sub)) rest.push(textPart(ctx, fit(ctx, s.sub, inter(500), 38, 28, R - L, 3, { lh: 1.45 }), L, { color: C.body }, 36));
        rest.push({ gap: 54, h: 92, draw: (top) => button(ctx, L, top, followText(info.brand), { font: font(700, 32, "Inter"), fill: C.ink, color: "#ffffff" }) });
        const t = fit(ctx, s.title, serif, 120, 64, R - L, 4, { lh: 1.04, maxH: CB - CT - partsSpace(rest) - 40, highlight: s.highlight });
        stack([textPart(ctx, t, L, o), ...rest], CT, CB, 0.46);
      }
    },
    photo: { head: serif, accent: "#ff6b6b", kicker: font(700, 24, "Inter"), body: (s) => font(500, s, "Inter"), badge: C.red, button: { font: font(700, 32, "Inter"), fill: "#ffffff", color: C.ink, arrow: C.red } },
  };
})();

// ---------------------------------------------------------------- 2. Blueprint

const blueprint: StyleDef = (() => {
  const C = { amber: "#ffc857", white: "#ffffff", body: "#d3e2ff", mono: "#a9c7ff", line: "rgba(255,255,255,0.75)" };
  const L = 90;
  const R = W - 90;
  const BOTTOM = 1168;
  const head = (s: number) => ({ base: font(700, s, "Space Grotesk") });
  const sg = (w: number) => (s: number) => ({ base: font(w, s, "Space Grotesk") });
  const mono = (w: number, s: number) => font(w, s, "JetBrains Mono");
  const chips: ChipStyle = { font: mono(700, 26), h: 66, pad: 26, gap: 16, r: 0, color: C.amber, stroke: C.amber, lw: 3, spacing: 1, upper: true };

  function stackArt(ctx: Ctx, x: number, y: number) {
    const plate = (cx: number, cy: number, fill: string, stroke: string) => {
      ctx.beginPath();
      ctx.moveTo(cx, cy - 70);
      ctx.lineTo(cx + 150, cy);
      ctx.lineTo(cx, cy + 70);
      ctx.lineTo(cx - 150, cy);
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - 150, cy);
      ctx.lineTo(cx - 150, cy + 26);
      ctx.lineTo(cx, cy + 96);
      ctx.lineTo(cx + 150, cy + 26);
      ctx.lineTo(cx + 150, cy);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx, cy + 70);
      ctx.lineTo(cx, cy + 96);
      ctx.stroke();
    };
    plate(x, y + 180, "rgba(255,255,255,0.06)", C.white);
    plate(x, y + 90, "rgba(255,255,255,0.10)", C.white);
    plate(x, y, "rgba(255,200,87,0.85)", C.amber);
    const dx = x + 196;
    ctx.setLineDash([8, 8]);
    ctx.strokeStyle = C.mono;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(dx, y + 276);
    ctx.lineTo(dx, y - 40);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(dx - 12, y - 26);
    ctx.lineTo(dx, y - 44);
    ctx.lineTo(dx + 12, y - 26);
    ctx.stroke();
  }

  return {
    id: "blueprint",
    name: "Blueprint",
    blurb: "Technical drawing on blue, amber notes",
    swatch: ["#1257ad", C.white, C.amber],
    fonts: [
      { family: "Inter", file: "inter-800", weight: 800 },
      ...[400, 500, 600, 700].map((w) => ({ family: "Space Grotesk", file: `space-grotesk-${w}`, weight: w })),
      ...[500, 700].map((w) => ({ family: "JetBrains Mono", file: `jetbrains-mono-${w}`, weight: w })),
    ],
    bg(ctx, _info, frame) {
      const g = ctx.createLinearGradient(0, 0, W, frame.height);
      g.addColorStop(0, "#1257ad");
      g.addColorStop(1, "#0a3166");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, frame.height);
      ctx.lineWidth = 1;
      for (let x = 0; x <= W; x += 30) {
        ctx.strokeStyle = x % 150 === 0 ? "rgba(255,255,255,0.15)" : "rgba(255,255,255,0.06)";
        ctx.beginPath();
        ctx.moveTo(x + 0.5, 0);
        ctx.lineTo(x + 0.5, frame.height);
        ctx.stroke();
      }
      for (let y = frame.offsetY % 30; y <= frame.height; y += 30) {
        ctx.strokeStyle = (y - frame.offsetY) % 150 === 0 ? "rgba(255,255,255,0.15)" : "rgba(255,255,255,0.06)";
        ctx.beginPath();
        ctx.moveTo(0, y + 0.5);
        ctx.lineTo(W, y + 0.5);
        ctx.stroke();
      }
      ctx.strokeStyle = C.white;
      ctx.lineWidth = 3;
      const bottom = frame.height - 40;
      for (const [cx, cy, dx, dy] of [[40, 40, 1, 1], [W - 40, 40, -1, 1], [40, bottom, 1, -1], [W - 40, bottom, -1, -1]] as const) {
        ctx.beginPath();
        ctx.moveTo(cx, cy + dy * 46);
        ctx.lineTo(cx, cy);
        ctx.lineTo(cx + dx * 46, cy);
        ctx.stroke();
      }
    },
    chrome(ctx, info) {
      badge(ctx, info.brand, L, 76, { wordColor: C.white, fallback: "#e8323b", maxWord: 500 });
      if (info.counter) spaced(ctx, `// SHEET ${counterText(info)}`, R, 112, mono(500, 22), C.mono, 1, "right");
      // Title block along the bottom, like an engineering drawing.
      const y0 = 1196;
      const h = 92;
      const c1 = L + 440;
      const c2 = R - 210;
      const mid = y0 + h / 2;
      ctx.strokeStyle = C.line;
      ctx.lineWidth = 2;
      ctx.strokeRect(L, y0, R - L, h);
      ctx.beginPath();
      ctx.moveTo(c1, y0);
      ctx.lineTo(c1, y0 + h);
      ctx.moveTo(c2, y0);
      ctx.lineTo(c2, y0 + h);
      ctx.stroke();
      ctx.save();
      ctx.textBaseline = "middle";
      const handle = info.brand.handle ? `@${info.brand.handle}` : info.brand.name;
      spaced(ctx, clip(ctx, handle, mono(500, 22), 400), L + 24, mid, mono(500, 22), C.white, 0);
      const label = (info.label || info.brand.name || "").toUpperCase();
      const lf = shrinkFont(ctx, label, (z) => mono(500, z), 20, 15, c2 - c1 - 40, 1);
      spaced(ctx, clip(ctx, label, lf, c2 - c1 - 40, 1), c1 + 24, mid, lf, C.mono, 1);
      if (info.right === "swipe") {
        spaced(ctx, "SWIPE", R - 86, mid, mono(700, 22), C.amber, 2, "right");
        arrow(ctx, R - 70, mid, C.amber, 44, 3);
      } else if (info.right === "site" && info.brand.site) {
        const site = info.brand.site.toUpperCase();
        const sf = shrinkFont(ctx, site, (z) => mono(700, z), 22, 15, 170, 1);
        spaced(ctx, clip(ctx, site, sf, 170, 1), R - 24, mid, sf, C.amber, 1, "right");
      }
      ctx.restore();
    },
    content(ctx, s, info) {
      const o: DrawOptions = { color: C.white, accent: C.amber };
      if (s.kind === "cover") {
        if (has(s.kicker)) spaced(ctx, clip(ctx, `// ${s.kicker.toUpperCase()}`, mono(700, 24), R - L, 2), L, 250, mono(700, 24), C.amber, 2);
        const t = fit(ctx, s.title, head, 112, 70, R - L, 4, { lh: 1.05, highlight: s.highlight });
        const y = put(ctx, t, L, 290, o);
        if (has(s.sub)) put(ctx, fit(ctx, s.sub, sg(500), 36, 26, 480, 5, { lh: 1.45 }), L, y + 44, { color: C.body });
        stackArt(ctx, 760, 850);
      } else if (s.kind === "list" && s.items.some((it) => has(it.detail))) {
        const t = fit(ctx, s.title, head, 72, 50, R - L, 3, { lh: 1.08, highlight: s.highlight });
        const y = put(ctx, t, L, 228, o) + 48;
        const gap = 24;
        const h = Math.min(190, (BOTTOM - 8 - y - gap * (s.items.length - 1)) / s.items.length);
        ctx.strokeStyle = C.mono;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(L + 14, y + h / 2);
        ctx.lineTo(L + 14, y + (s.items.length - 1) * (h + gap) + h / 2);
        ctx.stroke();
        s.items.forEach((it, k) => {
          const top = y + k * (h + gap);
          ctx.fillStyle = C.amber;
          ctx.beginPath();
          ctx.arc(L + 14, top + h / 2, 10, 0, TAU);
          ctx.fill();
          ctx.setLineDash([10, 8]);
          ctx.strokeStyle = C.line;
          ctx.lineWidth = 2;
          ctx.strokeRect(L + 50, top, R - L - 50, h);
          ctx.setLineDash([]);
          const tb = top + (h - 80) / 2 + 27;
          spaced(ctx, `[${String(info.listStart + k).padStart(2, "0")}]`, L + 76, tb - 2, mono(700, 22), C.amber, 1);
          const tf = font(700, 38, "Space Grotesk");
          ctx.font = tf;
          ctx.fillStyle = C.white;
          ctx.textAlign = "left";
          ctx.textBaseline = "alphabetic";
          ctx.fillText(clip(ctx, it.text, tf, R - L - 200), L + 160, tb);
          if (has(it.detail)) {
            const d = fit(ctx, it.detail, sg(400), 30, 22, R - L - 200, 2, { lh: 1.4 });
            put(ctx, d, L + 160, tb + 46 - d.size * 0.76, { color: C.body });
          }
        });
      } else if (s.kind === "list") {
        const parts: Part[] = [textPart(ctx, fit(ctx, s.title, head, 80, 52, R - L, 3, { lh: 1.08, highlight: s.highlight }), L, o)];
        s.items.forEach((it, k) => {
          const b = fit(ctx, it.text, sg(600), 44, 30, R - L - 120, 2, { lh: 1.2 });
          const part: Part = {
            gap: k ? 0 : 70,
            minGap: k ? 0 : 40,
            h: 150,
            minH: Math.max(104, blockH(b) + 30),
            draw: (top) => {
              ctx.strokeStyle = C.white;
              ctx.lineWidth = 3;
              ctx.strokeRect(L, top, 72, 72);
              ctx.strokeStyle = C.amber;
              ctx.lineWidth = 7;
              ctx.lineCap = "round";
              ctx.lineJoin = "round";
              ctx.beginPath();
              ctx.moveTo(L + 16, top + 38);
              ctx.lineTo(L + 32, top + 54);
              ctx.lineTo(L + 58, top + 20);
              ctx.stroke();
              put(ctx, b, L + 112, top + 36 - blockH(b) / 2, { color: C.white });
              ctx.setLineDash([6, 10]);
              ctx.strokeStyle = "rgba(255,255,255,0.35)";
              ctx.lineWidth = 2;
              ctx.beginPath();
              ctx.moveTo(L, top + part.h - 32);
              ctx.lineTo(R, top + part.h - 32);
              ctx.stroke();
              ctx.setLineDash([]);
            },
          };
          parts.push(part);
        });
        squeeze(parts, BOTTOM - CT);
        stack(parts, CT, BOTTOM, 0.45);
      } else if (s.kind === "statement") {
        const parts: Part[] = [
          { gap: 0, h: 30, draw: (top) => spaced(ctx, "// NOTE", L, top + 24, mono(700, 24), C.amber, 2) },
          textPart(ctx, fit(ctx, s.title, head, 100, 60, R - L, 4, { lh: 1.06, highlight: s.highlight }), L, o, 30),
        ];
        const c = chipsPart(ctx, s.tags, L, R - L, chips, 54);
        if (c) parts.push(c);
        if (has(s.sub)) parts.push(textPart(ctx, fit(ctx, s.sub, sg(500), 40, 28, R - L, 5, { lh: 1.5 }), L, { color: C.body }, 50));
        const top = CT + Math.max(0, (BOTTOM - CT - partsHeight(parts)) * 0.45);
        ctx.strokeStyle = C.amber;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(L - 40, top);
        ctx.lineTo(L - 40, top + partsHeight(parts));
        ctx.stroke();
        stack(parts, CT, BOTTOM, 0.45);
      } else {
        const rest: Part[] = [];
        if (has(s.sub)) rest.push(textPart(ctx, fit(ctx, s.sub, sg(500), 38, 28, R - L, 3, { lh: 1.45 }), L, { color: C.body }, 40));
        rest.push({ gap: 52, h: 88, draw: (top) => button(ctx, L, top, loudFollow(info.brand), { font: mono(700, 26), spacing: 1, h: 88, r: 0, stroke: C.amber, color: C.amber, alw: 3, pad: 34 }) });
        const t = fit(ctx, s.title, head, 108, 64, R - L, 4, { lh: 1.06, maxH: BOTTOM - CT - partsSpace(rest) - 30, highlight: s.highlight });
        stack([textPart(ctx, t, L, o), ...rest], CT, BOTTOM, 0.45);
      }
    },
    photo: { head, accent: C.amber, kicker: mono(700, 24), body: (s) => font(500, s, "Space Grotesk"), badge: "#e8323b", button: { font: font(700, 30, "Space Grotesk"), fill: C.amber, color: "#0a3166", arrow: "#0a3166" } },
  };
})();

// ---------------------------------------------------------------- 3. Poster

const poster: StyleDef = (() => {
  const C = { white: "#ffffff", yellow: "#ffd60a", ink: "#1a1033", body: "rgba(255,255,255,0.92)", magenta: "#b5179e" };
  const L = 84;
  const R = W - 84;
  const head = (s: number) => ({ base: font(400, s, "Bebas Neue"), upper: true });
  const chips: ChipStyle = { font: font(800, 26, "Inter"), h: 62, pad: 26, gap: 14, r: 31, color: C.ink, fill: C.yellow, spacing: 1, upper: true };

  function pill(ctx: Ctx, text: string, x: number, y: number) {
    ctx.save();
    const f = font(800, 22, "Inter");
    ctx.font = f;
    ctx.letterSpacing = "3px";
    const t = clip(ctx, text, f, R - L - 44, 3);
    const w = ctx.measureText(t).width + 44;
    rr(ctx, x, y, w, 50, 25);
    ctx.fillStyle = "#12051f";
    ctx.fill();
    ctx.fillStyle = C.white;
    ctx.textBaseline = "middle";
    ctx.fillText(t, x + 22, y + 26);
    ctx.restore();
  }

  function ticket(ctx: Ctx, brand: BrandMark, x: number, y: number, w: number, h: number, line1: string, line2: string) {
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(x + 24, y);
    ctx.lineTo(x + w - 24, y);
    ctx.arcTo(x + w, y, x + w, y + 24, 24);
    ctx.lineTo(x + w, y + h / 2 - 26);
    ctx.arc(x + w, y + h / 2, 26, -Math.PI / 2, Math.PI / 2, true);
    ctx.lineTo(x + w, y + h - 24);
    ctx.arcTo(x + w, y + h, x + w - 24, y + h, 24);
    ctx.lineTo(x + 24, y + h);
    ctx.arcTo(x, y + h, x, y + h - 24, 24);
    ctx.lineTo(x, y + h / 2 + 26);
    ctx.arc(x, y + h / 2, 26, Math.PI / 2, -Math.PI / 2, true);
    ctx.lineTo(x, y + 24);
    ctx.arcTo(x, y, x + 24, y, 24);
    ctx.closePath();
    ctx.shadowColor = "rgba(20,0,40,0.35)";
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 12;
    ctx.fillStyle = "#fffaf0";
    ctx.fill();
    ctx.restore();
    const stub = x + w - 190;
    ctx.setLineDash([10, 10]);
    ctx.strokeStyle = "rgba(26,16,51,0.35)";
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(stub, y + 20);
    ctx.lineTo(stub, y + h - 20);
    ctx.stroke();
    ctx.setLineDash([]);
    const f1 = font(400, 64, "Bebas Neue");
    const f2 = font(600, 28, "Inter");
    ctx.fillStyle = C.ink;
    ctx.font = f1;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(clip(ctx, line1.toUpperCase(), f1, stub - x - 80), x + 50, y + h / 2 + (line2 ? 4 : 22));
    if (line2) {
      ctx.font = f2;
      ctx.fillStyle = "#5b4a7a";
      ctx.fillText(clip(ctx, line2, f2, stub - x - 80), x + 50, y + h / 2 + 46);
    }
    badge(ctx, brand, stub + 65, y + h / 2 - 30, { size: 60, fallback: "#e8323b" });
  }

  return {
    id: "poster",
    name: "Event poster",
    blurb: "Bold purple to orange, tall headlines",
    swatch: ["#b5179e", C.white, C.yellow],
    fonts: [...[500, 600, 700, 800].map((w) => ({ family: "Inter", file: `inter-${w}`, weight: w })), { family: "Bebas Neue", file: "bebas-neue-400", weight: 400 }],
    bg(ctx, _info, frame) {
      const g = ctx.createLinearGradient(0, 0, W, frame.height);
      g.addColorStop(0, "#2a0a6e");
      g.addColorStop(0.55, "#b5179e");
      g.addColorStop(1, "#ff7a00");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, frame.height);
      const oy = frame.offsetY;
      ctx.fillStyle = "rgba(255,255,255,0.08)";
      ctx.beginPath();
      ctx.arc(W - 40, oy + 250, 300, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(60, oy + H - 110, 230, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = "rgba(255,255,255,0.18)";
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.arc(W - 40, oy + 250, 370, 0, TAU);
      ctx.stroke();
      ctx.fillStyle = "rgba(255,255,255,0.3)";
      for (let r = 0; r < 6; r++)
        for (let c = 0; c < 9; c++) {
          ctx.beginPath();
          ctx.arc(R - c * 24, oy + 160 + r * 24, 1.4 + (5 - r + 8 - c) * 0.3, 0, TAU);
          ctx.fill();
        }
    },
    chrome(ctx, info) {
      badge(ctx, info.brand, L, 76, { wordColor: C.white, fallback: "#e8323b", maxWord: 560 });
      if (info.counter) spaced(ctx, counterText(info), R, 112, font(700, 22, "Inter"), "rgba(255,255,255,0.85)", 2, "right");
      footer(ctx, info.brand, L, R, info.right, { handleFont: font(600, 24, "Inter"), handleColor: "rgba(255,255,255,0.85)", rightFont: font(800, 24, "Inter"), rightColor: C.white, arrowColor: C.yellow, swipe: "SWIPE" });
    },
    content(ctx, s, info) {
      const o: DrawOptions = { color: C.white, accent: C.yellow };
      if (s.kind === "cover") {
        if (has(s.kicker)) pill(ctx, s.kicker.toUpperCase(), L, 220);
        const y = put(ctx, fit(ctx, s.title, head, 190, 110, R - L, 4, { lh: 0.92, highlight: s.highlight }), L, 300, o);
        if (has(s.sub)) {
          // Dates and places ("24 to 26 Sept · Brussels") become a ticket; a sentence stays text.
          const [d1, ...rest] = s.sub.split(/\s+[·|]\s+/);
          if (rest.length || s.sub.trim().length <= 32) ticket(ctx, info.brand, L, Math.min(1060, Math.max(970, y + 50)), R - L, 160, d1 ?? "", rest.join(" · "));
          else put(ctx, fit(ctx, s.sub, inter(600), 40, 28, R - L, 3, { lh: 1.4 }), L, y + 40, { color: C.body });
        }
      } else if (s.kind === "statement") {
        ctx.font = font(800, 300, "Inter");
        const m = ctx.measureText("“");
        const qa = m.actualBoundingBoxAscent;
        const qh = qa + m.actualBoundingBoxDescent;
        const parts: Part[] = [
          {
            gap: 0,
            h: qh,
            draw: (top) => {
              ctx.font = font(800, 300, "Inter");
              ctx.fillStyle = C.yellow;
              ctx.textAlign = "left";
              ctx.textBaseline = "alphabetic";
              ctx.fillText("“", L - 6, top + qa);
            },
          },
          textPart(ctx, fit(ctx, s.title, head, 220, 120, R - L, 3, { lh: 0.9, highlight: s.highlight }), L, o, 40),
        ];
        const c = chipsPart(ctx, s.tags, L, R - L, chips, 44);
        if (c) parts.push(c);
        if (has(s.sub)) parts.push(textPart(ctx, fit(ctx, s.sub, inter(500), 42, 30, R - L - 40, 5, { lh: 1.5 }), L, { color: C.body }, 44));
        stack(parts, CT, CB, 0.46);
      } else if (s.kind === "list") {
        const parts: Part[] = [textPart(ctx, fit(ctx, s.title, head, 140, 90, R - L, 2, { lh: 0.9, highlight: s.highlight }), L, o)];
        s.items.forEach((it, k) => {
          const tt = fit(ctx, it.text, inter(700), 36, 26, R - L - 220, 3, { lh: 1.25 });
          const d = has(it.detail) ? fit(ctx, it.detail, inter(500), 28, 22, R - L - 220, 2, { lh: 1.35 }) : null;
          const inner = blockH(tt) + (d ? 8 + blockH(d) : 0);
          const part: Part = {
            gap: k ? 22 : 50,
            minGap: k ? 14 : 30,
            h: Math.max(150, Math.min(220, inner + 60)),
            minH: Math.max(104, inner + 28),
            draw: (top) => {
              const h = part.h;
              rr(ctx, L, top, R - L, h, 28);
              ctx.fillStyle = "rgba(255,255,255,0.14)";
              ctx.fill();
              ctx.strokeStyle = "rgba(255,255,255,0.35)";
              ctx.lineWidth = 2;
              ctx.stroke();
              ctx.fillStyle = C.yellow;
              ctx.font = font(400, 96, "Bebas Neue");
              ctx.textAlign = "left";
              ctx.textBaseline = "alphabetic";
              ctx.fillText(String(info.listStart + k).padStart(2, "0"), L + 40, top + h / 2 + 34);
              const ty = put(ctx, tt, L + 170, top + (h - inner) / 2, { color: C.white });
              if (d) put(ctx, d, L + 170, ty + 8, { color: "rgba(255,255,255,0.8)" });
            },
          };
          parts.push(part);
        });
        squeeze(parts, CB - CT);
        stack(parts, CT, CB, 0.46);
      } else {
        const rest: Part[] = [];
        if (has(s.sub)) rest.push(textPart(ctx, fit(ctx, s.sub, inter(600), 38, 28, R - L, 3, { lh: 1.45 }), L, { color: C.body }, 30));
        rest.push({ gap: 52, h: 92, draw: (top) => button(ctx, L, top, followText(info.brand), { font: font(800, 32, "Inter"), fill: C.white, color: C.ink, arrow: C.magenta }) });
        const t = fit(ctx, s.title, head, 230, 120, R - L, 3, { lh: 0.9, maxH: CB - CT - partsSpace(rest) - 40, highlight: s.highlight });
        stack([textPart(ctx, t, L, o), ...rest], CT, CB, 0.46);
      }
    },
    photo: { head, accent: C.yellow, kicker: font(800, 24, "Inter"), body: (s) => font(600, s, "Inter"), badge: "#e8323b", button: { font: font(800, 32, "Inter"), fill: C.white, color: C.ink, arrow: C.magenta } },
  };
})();

// ---------------------------------------------------------------- 4. Chat

const chat: StyleDef = (() => {
  const C = { bg: "#ffd60a", ink: "#111111", body: "#2b2b2b", muted: "#6b5d10", white: "#ffffff", grey: "#8a8a8a" };
  const L = 84;
  const R = W - 84;
  const head = (s: number) => ({ base: font(800, s, "Outfit") });
  const out = (w: number) => (s: number) => ({ base: font(w, s, "Outfit") });
  const box = (ctx: CanvasRenderingContext2D, x: number, by: number, w: number, size: number) => {
    rr(ctx, x - 14, by - size * 0.84, w + 28, size * 1.06, 16);
    ctx.fillStyle = C.ink;
    ctx.fill();
  };
  const chips: ChipStyle = { font: font(600, 30, "Outfit"), h: 64, pad: 28, gap: 14, r: 32, color: C.ink, fill: C.white };

  function bubble(ctx: Ctx, x: number, y: number, w: number, h: number, fill: string, tailLeft: boolean) {
    rr(ctx, x, y, w, h, Math.min(38, h / 2));
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.beginPath();
    if (tailLeft) {
      ctx.moveTo(x + 20, y + h - 30);
      ctx.lineTo(x - 18, y + h + 6);
      ctx.lineTo(x + 56, y + h - 4);
    } else {
      ctx.moveTo(x + w - 20, y + h - 30);
      ctx.lineTo(x + w + 18, y + h + 6);
      ctx.lineTo(x + w - 56, y + h - 4);
    }
    ctx.closePath();
    ctx.fill();
  }
  function typing(ctx: Ctx, x: number, y: number) {
    bubble(ctx, x, y, 150, 74, C.white, true);
    ctx.fillStyle = C.ink;
    for (const k of [0, 1, 2]) {
      ctx.beginPath();
      ctx.arc(x + 40 + k * 35, y + 37, 9, 0, TAU);
      ctx.fill();
    }
  }

  return {
    id: "chat",
    name: "Chat",
    blurb: "Bright yellow with chat bubbles",
    swatch: [C.bg, C.ink, C.white],
    fonts: [{ family: "Inter", file: "inter-800", weight: 800 }, ...[500, 600, 700, 800].map((w) => ({ family: "Outfit", file: `outfit-${w}`, weight: w }))],
    bg(ctx, _info, frame) {
      ctx.fillStyle = C.bg;
      ctx.fillRect(0, 0, W, frame.height);
      ctx.fillStyle = "rgba(0,0,0,0.07)";
      for (let y = 30; y < frame.height; y += 40)
        for (let x = 30 + ((y / 40) % 2) * 20; x < W; x += 40) {
          ctx.beginPath();
          ctx.arc(x, y, 2.5, 0, TAU);
          ctx.fill();
        }
    },
    chrome(ctx, info) {
      badge(ctx, info.brand, L, 76, { wordColor: C.ink, fallback: "#e8323b", maxWord: 560 });
      if (info.counter) spaced(ctx, `${info.index + 1} of ${info.count}`, R, 112, font(700, 24, "Outfit"), C.ink, 1, "right");
      footer(ctx, info.brand, L, R, info.right, { handleFont: font(600, 24, "Outfit"), handleColor: C.muted, rightFont: font(800, 26, "Outfit"), rightColor: C.ink });
    },
    content(ctx, s, info) {
      const o: DrawOptions = { color: C.ink, accent: C.bg, accentBox: box as DrawOptions["accentBox"] };
      if (s.kind === "cover") {
        if (has(s.kicker)) {
          ctx.save();
          const f = font(700, 24, "Outfit");
          ctx.font = f;
          ctx.letterSpacing = "3px";
          const t = clip(ctx, s.kicker.toUpperCase(), f, R - L - 44, 3);
          const kw = ctx.measureText(t).width + 44;
          rr(ctx, L, 220, kw, 52, 26);
          ctx.fillStyle = C.ink;
          ctx.fill();
          ctx.fillStyle = C.bg;
          ctx.textBaseline = "middle";
          ctx.fillText(t, L + 22, 247);
          ctx.restore();
        }
        const y = put(ctx, fit(ctx, s.title, head, 120, 72, R - L, 4, { lh: 1.14, highlight: s.highlight }), L, 316, o);
        if (has(s.sub)) put(ctx, fit(ctx, s.sub, out(500), 38, 28, 470, 3, { lh: 1.4 }), L, y + 44, { color: C.body });
        bubble(ctx, 650, 880, 330, 260, C.ink, false);
        if (s.title.includes("?")) {
          ctx.fillStyle = C.bg;
          ctx.font = font(800, 220, "Outfit");
          ctx.textAlign = "center";
          ctx.textBaseline = "alphabetic";
          ctx.fillText("?", 815, 1088);
          ctx.textAlign = "left";
        } else {
          ctx.fillStyle = C.bg;
          for (const k of [-1, 0, 1]) {
            ctx.beginPath();
            ctx.arc(815 + k * 70, 1010, 24, 0, TAU);
            ctx.fill();
          }
        }
        typing(ctx, 560, 1160);
      } else if (s.kind === "list") {
        const parts: Part[] = [textPart(ctx, fit(ctx, s.title, head, 96, 60, R - L, 2, { lh: 1.1, highlight: s.highlight }), L, o)];
        s.items.forEach((it, k) => {
          const left = k % 2 === 0;
          const tf = font(600, 42, "Outfit");
          ctx.font = tf;
          const text = clip(ctx, it.text, tf, 780);
          const d = has(it.detail) ? clip(ctx, it.detail, font(500, 28, "Outfit"), 780) : "";
          ctx.font = tf;
          const tw = ctx.measureText(text).width;
          ctx.font = font(500, 28, "Outfit");
          const dw = d ? ctx.measureText(d).width : 0;
          const w = Math.max(tw, dw) + 96;
          const part: Part = {
            gap: k ? 44 : 64,
            minGap: k ? 24 : 40,
            h: d ? 150 : 120,
            minH: d ? 128 : 96,
            draw: (top) => {
              const h = part.h;
              const x = left ? L : R - w;
              bubble(ctx, x, top, w, h, left ? C.white : C.ink, left);
              ctx.save();
              ctx.fillStyle = left ? C.ink : C.white;
              ctx.font = tf;
              ctx.textBaseline = "middle";
              ctx.fillText(text, x + 48, top + (d ? h / 2 - 22 : h / 2 + 2));
              if (d) {
                ctx.font = font(500, 28, "Outfit");
                ctx.fillStyle = left ? "#555555" : "#d0d0d0";
                ctx.fillText(d, x + 48, top + h - 46);
              }
              ctx.restore();
            },
          };
          parts.push(part);
        });
        // The "someone is typing" bubble only while there's room for it.
        if (s.items.length <= 3) parts.push({ gap: 44, minGap: 28, h: 74, draw: (top) => typing(ctx, L, top) });
        squeeze(parts, CB - CT);
        stack(parts, CT, CB, 0.46);
      } else if (s.kind === "statement") {
        const parts: Part[] = [textPart(ctx, fit(ctx, s.title, head, 104, 64, R - L, 3, { lh: 1.14, highlight: s.highlight }), L, o)];
        const commentBox = /comment/i.test(`${s.title} ${s.sub}`);
        if (commentBox)
          parts.push({
            gap: 64,
            h: 110,
            draw: (y) => {
              rr(ctx, L, y, R - L, 110, 55);
              ctx.fillStyle = C.white;
              ctx.fill();
              ctx.save();
              ctx.textBaseline = "middle";
              ctx.fillStyle = C.grey;
              ctx.font = font(500, 36, "Outfit");
              ctx.fillText("Add a comment…", L + 44, y + 56);
              rr(ctx, R - 150, y + 20, 120, 70, 35);
              ctx.fillStyle = C.ink;
              ctx.fill();
              ctx.fillStyle = C.bg;
              ctx.font = font(700, 30, "Outfit");
              ctx.textAlign = "center";
              ctx.fillText("Post", R - 90, y + 56);
              ctx.restore();
            },
          });
        const c = chipsPart(ctx, s.tags, L, R - L, chips, 50);
        if (c) parts.push(c);
        if (has(s.sub)) {
          if (commentBox) parts.push(textPart(ctx, fit(ctx, s.sub, out(500), 40, 28, R - L, 5, { lh: 1.45 }), L, { color: C.body }, 56));
          else {
            const b = fit(ctx, s.sub, out(500), 38, 28, R - L - 100, 5, { lh: 1.45 });
            const h = blockH(b) + 80;
            parts.push({
              gap: 56,
              h,
              draw: (top) => {
                bubble(ctx, L, top, R - L, h, C.white, true);
                put(ctx, b, L + 50, top + 40, { color: C.body });
              },
            });
          }
        }
        stack(parts, CT, CB, 0.46);
      } else {
        const rest: Part[] = [];
        if (has(s.sub)) rest.push(textPart(ctx, fit(ctx, s.sub, out(500), 40, 28, R - L, 3, { lh: 1.45 }), L, { color: C.body }, 40));
        rest.push({ gap: 52, h: 96, draw: (top) => button(ctx, L, top, followText(info.brand), { font: font(700, 34, "Outfit"), h: 96, fill: C.ink, color: C.bg }) });
        const t = fit(ctx, s.title, head, 112, 70, R - L, 4, { lh: 1.14, maxH: CB - CT - partsSpace(rest) - 40, highlight: s.highlight });
        stack([textPart(ctx, t, L, o), ...rest], CT, CB, 0.46);
      }
    },
    photo: { head, accent: C.bg, kicker: font(700, 24, "Outfit"), body: (s) => font(500, s, "Outfit"), badge: "#e8323b", button: { font: font(700, 34, "Outfit"), fill: C.bg, color: C.ink, arrow: C.ink } },
  };
})();

// ---------------------------------------------------------------- 5. Mint

const mint: StyleDef = (() => {
  const C = { bg: "#e4f5f0", dark: "#0b3b3c", body: "#3f6466", teal: "#0e9f9a", card: "#ffffff", muted: "#6b8f90" };
  const L = 84;
  const R = W - 84;
  const pj = (w: number, s: number) => font(w, s, "Plus Jakarta Sans");
  const head = (s: number) => ({ base: pj(800, s), tight: 0.08 });
  const pjf = (w: number) => (s: number) => ({ base: pj(w, s), tight: 0.06 });
  const chips: ChipStyle = { font: pj(700, 28), h: 60, pad: 26, gap: 14, r: 30, color: C.teal, fill: "#e4f5f0" };
  const card = (ctx: Ctx, x: number, y: number, w: number, h: number, r = 36) => {
    ctx.save();
    ctx.shadowColor = "rgba(11,59,60,0.10)";
    ctx.shadowBlur = 30;
    ctx.shadowOffsetY = 10;
    rr(ctx, x, y, w, h, r);
    ctx.fillStyle = C.card;
    ctx.fill();
    ctx.restore();
  };
  function check(ctx: Ctx, cx: number, cy: number, r: number, color = C.teal) {
    ctx.save();
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = r * 0.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.42, cy + r * 0.02);
    ctx.lineTo(cx - r * 0.1, cy + r * 0.34);
    ctx.lineTo(cx + r * 0.45, cy - r * 0.3);
    ctx.stroke();
    ctx.restore();
  }
  function stepper(ctx: Ctx, y: number, steps: number) {
    const r = 40;
    const x0 = L + r + 10;
    const x1 = R - r - 10;
    const n = steps || 3;
    const step = (x1 - x0) / (n - 1);
    ctx.save();
    ctx.strokeStyle = C.teal;
    ctx.lineWidth = 6;
    ctx.lineCap = "round";
    ctx.setLineDash([2, 16]);
    ctx.beginPath();
    ctx.moveTo(x0, y);
    ctx.lineTo(x1, y);
    ctx.stroke();
    ctx.setLineDash([]);
    for (let k = 0; k < n; k++) {
      const cx = x0 + k * step;
      ctx.fillStyle = C.bg;
      ctx.beginPath();
      ctx.arc(cx, y, r + 12, 0, TAU);
      ctx.fill();
      if (!steps) check(ctx, cx, y, r);
      else {
        ctx.fillStyle = C.teal;
        ctx.beginPath();
        ctx.arc(cx, y, r, 0, TAU);
        ctx.fill();
        ctx.fillStyle = "#ffffff";
        ctx.font = pj(800, 36);
        ctx.textAlign = "center";
        ctx.textBaseline = "middle";
        ctx.fillText(String(k + 1), cx, y + 2);
      }
    }
    ctx.restore();
  }

  return {
    id: "mint",
    name: "Fresh mint",
    blurb: "Calm mint with white cards and ticks",
    swatch: [C.bg, C.dark, C.teal],
    fonts: [{ family: "Inter", file: "inter-800", weight: 800 }, ...[500, 600, 700, 800].map((w) => ({ family: "Plus Jakarta Sans", file: `plus-jakarta-sans-${w}`, weight: w }))],
    bg(ctx, _info, frame) {
      ctx.fillStyle = C.bg;
      ctx.fillRect(0, 0, W, frame.height);
      ctx.fillStyle = "rgba(14,159,154,0.10)";
      ctx.beginPath();
      ctx.arc(W + 40, -40, 420, 0, TAU);
      ctx.fill();
      ctx.beginPath();
      ctx.arc(-80, frame.height + 60, 380, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = "rgba(14,159,154,0.16)";
      ctx.lineWidth = 4;
      ctx.lineCap = "round";
      for (let y = 70; y < frame.height; y += 120)
        for (let x = 60 + ((y / 120) % 2) * 60; x < W; x += 120) {
          ctx.beginPath();
          ctx.moveTo(x - 9, y);
          ctx.lineTo(x + 9, y);
          ctx.moveTo(x, y - 9);
          ctx.lineTo(x, y + 9);
          ctx.stroke();
        }
    },
    chrome(ctx, info) {
      badge(ctx, info.brand, L, 76, { wordColor: C.dark, fallback: "#e8323b", maxWord: 560 });
      if (info.counter) spaced(ctx, counterText(info), R, 112, pj(700, 22), C.muted, 2, "right");
      footer(ctx, info.brand, L, R, info.right, { handleFont: pj(600, 24), handleColor: C.muted, rightFont: pj(800, 24), rightColor: C.dark, arrowColor: C.teal });
    },
    content(ctx, s, info) {
      const o: DrawOptions = { color: C.dark, accent: C.teal };
      if (s.kind === "cover") {
        if (has(s.kicker)) {
          ctx.save();
          const f = pj(800, 22);
          ctx.font = f;
          ctx.letterSpacing = "3px";
          const t = clip(ctx, s.kicker.toUpperCase(), f, R - L - 44, 3);
          const kw = ctx.measureText(t).width + 44;
          rr(ctx, L, 220, kw, 50, 25);
          ctx.fillStyle = C.teal;
          ctx.fill();
          ctx.fillStyle = "#ffffff";
          ctx.textBaseline = "middle";
          ctx.fillText(t, L + 22, 246);
          ctx.restore();
        }
        const y = put(ctx, fit(ctx, s.title, head, 100, 64, R - L, 4, { lh: 1.08, highlight: s.highlight }), L, 304, o);
        const lead = /^\s*(\d+)\b/.exec(s.title);
        const n = lead ? Number(lead[1]) : 0;
        stepper(ctx, Math.max(y + 96, 820), n >= 2 && n <= 7 ? n : 0);
        card(ctx, L, 960, R - L, 230);
        if (has(s.sub)) put(ctx, fit(ctx, s.sub, pjf(600), 38, 28, R - L - 100, 2, { lh: 1.4 }), L + 50, 1000, { color: C.dark });
        ctx.save();
        ctx.strokeStyle = C.teal;
        ctx.lineWidth = 6;
        ctx.lineJoin = "round";
        ctx.lineCap = "round";
        const by = 1140;
        ctx.beginPath();
        ctx.moveTo(L + 50, by);
        ctx.lineTo(L + 420, by);
        ctx.lineTo(L + 450, by - 34);
        ctx.lineTo(L + 490, by + 30);
        ctx.lineTo(L + 520, by - 14);
        ctx.lineTo(L + 540, by);
        ctx.lineTo(R - 50, by);
        ctx.stroke();
        ctx.restore();
      } else if (s.kind === "list") {
        const parts: Part[] = [textPart(ctx, fit(ctx, s.title, head, 80, 54, R - L, 2, { lh: 1.1, highlight: s.highlight }), L, o)];
        s.items.forEach((it, k) => {
          const tt = fit(ctx, it.text, pjf(800), 38, 28, R - L - 190, 2, { lh: 1.2 });
          const d = has(it.detail) ? fit(ctx, it.detail, pjf(500), 30, 22, R - L - 190, 2, { lh: 1.4 }) : null;
          const label = info.itemWord ? `${info.itemWord} ${String(info.listStart + k).padStart(2, "0")}` : String(info.listStart + k).padStart(2, "0");
          const ch = 22 + 18 + blockH(tt) + (d ? 10 + blockH(d) : 0);
          const part: Part = {
            gap: k ? 24 : 52,
            minGap: k ? 14 : 32,
            h: Math.max(170, ch + 80),
            minH: ch + 36,
            draw: (top) => {
              const h = part.h;
              card(ctx, L, top, R - L, h, 30);
              check(ctx, L + 70, top + h / 2, 34);
              const c0 = top + (h - ch) / 2;
              spaced(ctx, label, L + 136, c0 + 17, pj(800, 22), C.teal, 3);
              const ty = put(ctx, tt, L + 136, c0 + 40, { color: C.dark });
              if (d) put(ctx, d, L + 136, ty + 10, { color: C.body });
            },
          };
          parts.push(part);
        });
        squeeze(parts, CB - CT);
        stack(parts, CT, CB, 0.46);
      } else if (s.kind === "statement") {
        const iw = R - L - 120;
        const parts: Part[] = [textPart(ctx, fit(ctx, s.title, head, 96, 60, iw, 4, { lh: 1.1, highlight: s.highlight }), L + 60, o)];
        const c = chipsPart(ctx, s.tags, L + 60, iw, chips, 44);
        if (c) parts.push(c);
        if (has(s.sub)) parts.push(textPart(ctx, fit(ctx, s.sub, pjf(500), 38, 28, iw, 5, { lh: 1.45 }), L + 60, { color: C.body }, 40));
        const ch = partsHeight(parts) + 150;
        const top = CT + (CB - CT - ch) / 2;
        card(ctx, L, top, R - L, ch, 44);
        ctx.fillStyle = C.teal;
        rr(ctx, L, top + 60, 10, ch - 120, 5);
        ctx.fill();
        stack(parts, top + 75, top + ch - 75, 0);
      } else {
        const iw = R - L - 120;
        const rest: Part[] = [];
        if (has(s.sub)) rest.push(textPart(ctx, fit(ctx, s.sub, pjf(500), 36, 26, iw, 4, { lh: 1.45 }), L + 60, { color: C.body }, 36));
        rest.push({ gap: 50, h: 90, draw: (top) => button(ctx, L + 60, top, followText(info.brand), { font: pj(800, 30), h: 90, fill: C.teal, color: "#ffffff" }) });
        const t = fit(ctx, s.title, head, 104, 64, iw, 3, { lh: 1.1, maxH: CB - CT - 140 - partsSpace(rest) - 20, highlight: s.highlight });
        const parts = [textPart(ctx, t, L + 60, o), ...rest];
        const ch = partsHeight(parts) + 150;
        const top = CT + (CB - CT - ch) / 2;
        card(ctx, L, top, R - L, ch, 44);
        stack(parts, top + 75, top + ch - 75, 0);
      }
    },
    photo: { head, accent: "#7ff0d6", kicker: pj(800, 22), body: (s) => pj(600, s), badge: "#e8323b", button: { font: pj(800, 30), fill: C.teal, color: "#ffffff", arrow: "#ffffff" } },
  };
})();

// ---------------------------------------------------------------- 6. Clean app

const ICONS: Record<string, (ctx: Ctx, x: number, y: number) => void> = {
  doc(ctx, x, y) {
    ctx.strokeRect(x - 14, y - 18, 28, 36);
    ctx.beginPath();
    ctx.moveTo(x - 7, y - 6);
    ctx.lineTo(x + 7, y - 6);
    ctx.moveTo(x - 7, y + 3);
    ctx.lineTo(x + 7, y + 3);
    ctx.moveTo(x - 7, y + 11);
    ctx.lineTo(x + 2, y + 11);
    ctx.stroke();
  },
  flask(ctx, x, y) {
    ctx.beginPath();
    ctx.moveTo(x - 6, y - 18);
    ctx.lineTo(x - 6, y - 4);
    ctx.lineTo(x - 16, y + 16);
    ctx.lineTo(x + 16, y + 16);
    ctx.lineTo(x + 6, y - 4);
    ctx.lineTo(x + 6, y - 18);
    ctx.moveTo(x - 10, y - 18);
    ctx.lineTo(x + 10, y - 18);
    ctx.moveTo(x - 11, y + 6);
    ctx.lineTo(x + 11, y + 6);
    ctx.stroke();
  },
  pill(ctx, x, y) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(-0.7);
    rr(ctx, -20, -9, 40, 18, 9);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(0, -9);
    ctx.lineTo(0, 9);
    ctx.stroke();
    ctx.restore();
  },
  pulse(ctx, x, y) {
    ctx.beginPath();
    ctx.moveTo(x - 20, y);
    ctx.lineTo(x - 8, y);
    ctx.lineTo(x - 3, y - 14);
    ctx.lineTo(x + 4, y + 14);
    ctx.lineTo(x + 9, y);
    ctx.lineTo(x + 20, y);
    ctx.stroke();
  },
  gear(ctx, x, y) {
    ctx.beginPath();
    ctx.arc(x, y, 9, 0, TAU);
    ctx.stroke();
    for (let k = 0; k < 8; k++) {
      const a = (k * Math.PI) / 4;
      ctx.beginPath();
      ctx.moveTo(x + Math.cos(a) * 13, y + Math.sin(a) * 13);
      ctx.lineTo(x + Math.cos(a) * 19, y + Math.sin(a) * 19);
      ctx.stroke();
    }
  },
  down(ctx, x, y) {
    ctx.beginPath();
    ctx.moveTo(x, y - 16);
    ctx.lineTo(x, y + 14);
    ctx.moveTo(x - 11, y + 4);
    ctx.lineTo(x, y + 15);
    ctx.lineTo(x + 11, y + 4);
    ctx.stroke();
  },
  target(ctx, x, y) {
    ctx.beginPath();
    ctx.arc(x, y, 16, 0, TAU);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, 7, 0, TAU);
    ctx.stroke();
  },
  clock(ctx, x, y) {
    ctx.beginPath();
    ctx.arc(x, y, 17, 0, TAU);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x, y - 9);
    ctx.lineTo(x, y);
    ctx.lineTo(x + 8, y + 5);
    ctx.stroke();
  },
  users(ctx, x, y) {
    ctx.beginPath();
    ctx.arc(x - 6, y - 6, 7, 0, TAU);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x - 6, y + 18, 14, Math.PI * 1.15, Math.PI * 1.85);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x + 10, y - 3, 5, 0, TAU);
    ctx.stroke();
  },
  shield(ctx, x, y) {
    ctx.beginPath();
    ctx.moveTo(x, y - 18);
    ctx.lineTo(x + 15, y - 11);
    ctx.quadraticCurveTo(x + 14, y + 10, x, y + 18);
    ctx.quadraticCurveTo(x - 14, y + 10, x - 15, y - 11);
    ctx.closePath();
    ctx.stroke();
  },
  chart(ctx, x, y) {
    ctx.beginPath();
    ctx.moveTo(x - 17, y + 15);
    ctx.lineTo(x - 5, y + 2);
    ctx.lineTo(x + 3, y + 9);
    ctx.lineTo(x + 17, y - 10);
    ctx.moveTo(x + 7, y - 11);
    ctx.lineTo(x + 17, y - 10);
    ctx.lineTo(x + 17, y);
    ctx.stroke();
  },
  bulb(ctx, x, y) {
    ctx.beginPath();
    ctx.arc(x, y - 5, 11, Math.PI * 0.8, Math.PI * 2.2);
    ctx.lineTo(x + 5, y + 10);
    ctx.lineTo(x - 5, y + 10);
    ctx.closePath();
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x - 5, y + 16);
    ctx.lineTo(x + 5, y + 16);
    ctx.stroke();
  },
  check(ctx, x, y) {
    ctx.beginPath();
    ctx.moveTo(x - 13, y);
    ctx.lineTo(x - 4, y + 10);
    ctx.lineTo(x + 14, y - 10);
    ctx.stroke();
  },
  star(ctx, x, y) {
    ctx.beginPath();
    for (let k = 0; k < 10; k++) {
      const a = -Math.PI / 2 + (k * Math.PI) / 5;
      const r = k % 2 ? 7 : 17;
      ctx.lineTo(x + Math.cos(a) * r, y + Math.sin(a) * r);
    }
    ctx.closePath();
    ctx.stroke();
  },
  bolt(ctx, x, y) {
    ctx.beginPath();
    ctx.moveTo(x + 4, y - 18);
    ctx.lineTo(x - 10, y + 3);
    ctx.lineTo(x, y + 3);
    ctx.lineTo(x - 4, y + 18);
    ctx.lineTo(x + 10, y - 3);
    ctx.lineTo(x, y - 3);
    ctx.closePath();
    ctx.stroke();
  },
};

const ICON_WORDS: [RegExp, string][] = [
  [/document|paper|form|record|note|report/i, "doc"],
  [/test|lab|result|research|science/i, "flask"],
  [/medic|pill|prescri|drug|pharma/i, "pill"],
  [/monitor|heart|vital|health|care\b/i, "pulse"],
  [/admin|setting|config|setup|process/i, "gear"],
  [/less|reduce|lower|save|cut/i, "down"],
  [/accura|precis|target|goal|focus/i, "target"],
  [/time|fast|quick|hour|minute|speed/i, "clock"],
  [/team|people|customer|client|staff|community/i, "users"],
  [/secur|safe|privacy|protect|trust/i, "shield"],
  [/grow|scale|increase|sales|revenue|result/i, "chart"],
  [/idea|insight|\bai\b|smart|learn/i, "bulb"],
];
const FALLBACK_ICONS = ["check", "star", "bolt", "bulb", "chart"];
export const iconFor = (text: string, k: number) => ICON_WORDS.find(([re]) => re.test(text))?.[1] ?? FALLBACK_ICONS[k % FALLBACK_ICONS.length]!;

const app: StyleDef = (() => {
  const C = { navy: "#0b1f44", body: "#4a5b7a", teal: "#11a39a", muted: "#7a8ba8", panel: "#ffffff", soft: "#eef3fb", line: "#d6e0f0" };
  const L = 84;
  const R = W - 84;
  const sora = (w: number, s: number) => font(w, s, "Sora");
  const head = (s: number) => ({ base: sora(700, s) });
  const sf = (w: number) => (s: number) => ({ base: sora(w, s) });
  const chips: ChipStyle = { font: sora(600, 28), h: 62, pad: 26, gap: 14, r: 16, color: C.navy, fill: "#ffffff", stroke: C.line, lw: 2 };
  const panel = (ctx: Ctx, x: number, y: number, w: number, h: number, r = 28) => {
    ctx.save();
    ctx.shadowColor = "rgba(11,31,68,0.14)";
    ctx.shadowBlur = 40;
    ctx.shadowOffsetY = 16;
    rr(ctx, x, y, w, h, r);
    ctx.fillStyle = C.panel;
    ctx.fill();
    ctx.restore();
  };
  function iconCircle(ctx: Ctx, x: number, y: number, name: string) {
    ctx.save();
    ctx.fillStyle = C.teal;
    ctx.beginPath();
    ctx.arc(x, y, 38, 0, TAU);
    ctx.fill();
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    (ICONS[name] ?? ICONS.check!)(ctx, x, y);
    ctx.restore();
  }
  function dashboard(ctx: Ctx, brand: BrandMark, x: number, y: number, w: number, h: number) {
    panel(ctx, x, y, w, h, 30);
    ctx.save();
    rr(ctx, x, y, w, h, 30);
    ctx.clip();
    ctx.fillStyle = C.navy;
    ctx.fillRect(x, y, 140, h);
    badge(ctx, brand, x + 40, y + 34, { size: 60, fallback: "#e8323b" });
    for (const k of [0, 1, 2, 3, 4]) {
      rr(ctx, x + 44, y + 140 + k * 60, 52, 14, 7);
      ctx.fillStyle = k === 0 ? C.teal : "rgba(255,255,255,0.28)";
      ctx.fill();
    }
    const mx = x + 180;
    const mw = w - 180 - 40;
    const tf = sora(700, 28);
    ctx.fillStyle = C.navy;
    ctx.font = tf;
    ctx.textAlign = "left";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(clip(ctx, (brand.name || "Dashboard").toUpperCase(), tf, mw - 260), mx, y + 76);
    rr(ctx, mx + mw - 230, y + 46, 170, 42, 21);
    ctx.fillStyle = C.soft;
    ctx.fill();
    ctx.fillStyle = C.teal;
    ctx.beginPath();
    ctx.arc(mx + mw - 21, y + 67, 21, 0, TAU);
    ctx.fill();
    const cw = (mw - 40) / 3;
    for (const k of [0, 1, 2]) {
      const cx = mx + k * (cw + 20);
      const cy = y + 112;
      rr(ctx, cx, cy, cw, 112, 18);
      ctx.fillStyle = C.soft;
      ctx.fill();
      rr(ctx, cx + 22, cy + 26, cw * 0.46, 12, 6);
      ctx.fillStyle = "#c5d3ea";
      ctx.fill();
      rr(ctx, cx + 22, cy + 56, cw * 0.36, 28, 9);
      ctx.fillStyle = k === 1 ? C.teal : C.navy;
      ctx.fill();
      ctx.fillStyle = k === 1 ? "rgba(17,163,154,0.45)" : "rgba(11,31,68,0.22)";
      [0.5, 0.8, 0.6, 1].forEach((v, j) => {
        const bh = 36 * v;
        ctx.fillRect(cx + cw - 76 + j * 14, cy + 86 - bh, 9, bh);
      });
    }
    const gx = mx;
    const gy = y + 248;
    const gw = mw;
    const gh = h - 248 - 34;
    if (gh > 70) {
      rr(ctx, gx, gy, gw, gh, 18);
      ctx.fillStyle = C.soft;
      ctx.fill();
      ctx.strokeStyle = C.line;
      ctx.lineWidth = 2;
      for (let k = 1; k < 4; k++) {
        const ly = gy + (gh * k) / 4;
        ctx.beginPath();
        ctx.moveTo(gx + 24, ly);
        ctx.lineTo(gx + gw - 24, ly);
        ctx.stroke();
      }
      const vals = [0.22, 0.4, 0.33, 0.52, 0.46, 0.63, 0.58, 0.74, 0.7, 0.86];
      const pts = vals.map((v, k) => [gx + 34 + (k / (vals.length - 1)) * (gw - 68), gy + gh - 22 - v * (gh - 48)] as const);
      const grad = ctx.createLinearGradient(0, gy, 0, gy + gh);
      grad.addColorStop(0, "rgba(17,163,154,0.32)");
      grad.addColorStop(1, "rgba(17,163,154,0)");
      ctx.beginPath();
      pts.forEach(([px, py], k) => (k ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
      ctx.lineTo(pts[pts.length - 1]![0], gy + gh - 8);
      ctx.lineTo(pts[0]![0], gy + gh - 8);
      ctx.closePath();
      ctx.fillStyle = grad;
      ctx.fill();
      ctx.strokeStyle = C.teal;
      ctx.lineWidth = 5;
      ctx.lineJoin = "round";
      ctx.beginPath();
      pts.forEach(([px, py], k) => (k ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
      ctx.stroke();
      const [lx, ly] = pts[pts.length - 1]!;
      ctx.fillStyle = "#ffffff";
      ctx.beginPath();
      ctx.arc(lx, ly, 10, 0, TAU);
      ctx.fill();
      ctx.strokeStyle = C.teal;
      ctx.lineWidth = 4;
      ctx.stroke();
    }
    ctx.restore();
  }

  return {
    id: "app",
    name: "Clean app",
    blurb: "Light blue with an app dashboard",
    swatch: ["#eaf2ff", C.navy, C.teal],
    fonts: [{ family: "Inter", file: "inter-800", weight: 800 }, ...[400, 600, 700].map((w) => ({ family: "Sora", file: `sora-${w}`, weight: w }))],
    bg(ctx, _info, frame) {
      const g = ctx.createLinearGradient(0, 0, 0, frame.height);
      g.addColorStop(0, "#f8fbff");
      g.addColorStop(1, "#dfeaff");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, frame.height);
      ctx.fillStyle = "rgba(17,163,154,0.10)";
      ctx.beginPath();
      ctx.arc(W - 120, frame.offsetY + 380, 360, 0, TAU);
      ctx.fill();
    },
    chrome(ctx, info) {
      badge(ctx, info.brand, L, 76, { wordColor: C.navy, fallback: "#e8323b", maxWord: 560 });
      if (info.counter) spaced(ctx, counterText(info), R, 112, sora(600, 22), C.muted, 2, "right");
      footer(ctx, info.brand, L, R, info.right, { handleFont: sora(600, 24), handleColor: C.muted, rightFont: sora(700, 24), rightColor: C.navy, arrowColor: C.teal });
    },
    content(ctx, s, info) {
      const o: DrawOptions = { color: C.navy, accent: C.teal };
      if (s.kind === "cover") {
        let y = 292;
        if (has(s.kicker)) {
          ctx.fillStyle = C.teal;
          rr(ctx, L, 238, 40, 6, 3);
          ctx.fill();
          spaced(ctx, clip(ctx, s.kicker.toUpperCase(), sora(700, 22), R - L - 60, 3), L + 56, 248, sora(700, 22), C.teal, 3);
        }
        y = put(ctx, fit(ctx, s.title, head, 92, 60, R - L, 4, { lh: 1.12, highlight: s.highlight }), L, 292, o);
        if (has(s.sub)) y = put(ctx, fit(ctx, s.sub, sf(400), 34, 26, R - L, 2, { lh: 1.45 }), L, y + 28, { color: C.body });
        const top = Math.max(y + 64, 740);
        dashboard(ctx, info.brand, L, top, R - L, 1196 - top);
      } else if (s.kind === "list" && s.items.length >= 5) {
        const cw = (R - L - 24) / 2;
        const ch = 214;
        const rowsN = Math.ceil(s.items.length / 2);
        stack(
          [
            textPart(ctx, fit(ctx, s.title, head, 80, 52, R - L, 2, { lh: 1.12, highlight: s.highlight }), L, o),
            {
              gap: 52,
              h: rowsN * ch + (rowsN - 1) * 24,
              draw: (y) =>
                s.items.forEach((it, k) => {
                  const col = k % 2;
                  const row = Math.floor(k / 2);
                  const full = k === s.items.length - 1 && s.items.length % 2 === 1;
                  const x = L + col * (cw + 24);
                  const top = y + row * (ch + 24);
                  const w = full ? R - L : cw;
                  panel(ctx, x, top, w, ch, 26);
                  iconCircle(ctx, x + 70, top + 70, iconFor(it.text, k));
                  const tt = fit(ctx, it.text, sf(600), 32, 24, w - 68, 2, { lh: 1.2 });
                  put(ctx, tt, x + 34, top + ch - 30 - blockH(tt), { color: C.navy });
                }),
            },
          ],
          CT,
          CB,
          0.46,
        );
      } else if (s.kind === "list") {
        const parts: Part[] = [textPart(ctx, fit(ctx, s.title, head, 84, 56, R - L, 2, { lh: 1.12, highlight: s.highlight }), L, o)];
        s.items.forEach((it, k) => {
          const tt = fit(ctx, it.text, sf(700), 40, 28, R - L - 200, 2, { lh: 1.2 });
          const d = has(it.detail) ? fit(ctx, it.detail, sf(400), 28, 22, R - L - 200, 2, { lh: 1.35 }) : null;
          const inner = blockH(tt) + (d ? 8 + blockH(d) : 0);
          const part: Part = {
            gap: k ? 26 : 56,
            minGap: k ? 16 : 36,
            h: Math.max(164, inner + 64),
            minH: Math.max(120, inner + 36),
            draw: (top) => {
              const h = part.h;
              panel(ctx, L, top, R - L, h, 26);
              iconCircle(ctx, L + 92, top + h / 2, iconFor(it.text, k));
              const ty = put(ctx, tt, L + 160, top + (h - inner) / 2, { color: C.navy });
              if (d) put(ctx, d, L + 160, ty + 8, { color: C.body });
            },
          };
          parts.push(part);
        });
        squeeze(parts, CB - CT);
        stack(parts, CT, CB, 0.46);
      } else if (s.kind === "statement") {
        const parts: Part[] = [textPart(ctx, fit(ctx, s.title, head, 92, 58, R - L, 4, { lh: 1.12, highlight: s.highlight }), L, o)];
        const c = chipsPart(ctx, s.tags, L, R - L, chips, 48);
        if (c) parts.push(c);
        if (has(s.sub)) {
          const b = fit(ctx, s.sub, sf(400), 36, 26, R - L - 100, 5, { lh: 1.5 });
          const h = blockH(b) + 90;
          parts.push({
            gap: 48,
            h,
            draw: (top) => {
              panel(ctx, L, top, R - L, h, 26);
              ctx.fillStyle = C.teal;
              rr(ctx, L, top + 26, 8, h - 52, 4);
              ctx.fill();
              put(ctx, b, L + 50, top + 45, { color: C.body });
            },
          });
        }
        stack(parts, CT, CB, 0.46);
      } else {
        const rest: Part[] = [];
        if (has(s.sub)) rest.push(textPart(ctx, fit(ctx, s.sub, sf(400), 36, 26, R - L, 3, { lh: 1.45 }), L, { color: C.body }, 36));
        rest.push({ gap: 52, h: 90, draw: (top) => button(ctx, L, top, followText(info.brand), { font: sora(700, 30), h: 90, fill: C.teal, color: "#ffffff" }) });
        const t = fit(ctx, s.title, head, 100, 60, R - L, 4, { lh: 1.12, maxH: CB - CT - partsSpace(rest) - 40, highlight: s.highlight });
        stack([textPart(ctx, t, L, o), ...rest], CT, CB, 0.46);
      }
    },
    photo: { head, accent: "#5eead4", kicker: sora(700, 22), body: (s) => sora(400, s), badge: "#e8323b", button: { font: sora(700, 30), fill: C.teal, color: "#ffffff", arrow: "#ffffff" } },
  };
})();

// ---------------------------------------------------------------- 7. Neon

const neon: StyleDef = (() => {
  const C = { bg: "#05060b", cyan: "#19e3ff", pink: "#ff2e93", white: "#ffffff", body: "#aab4c8" };
  const L = 84;
  const R = W - 84;
  const head = (s: number) => ({ base: font(700, s, "Unbounded") });
  const sg = (w: number) => (s: number) => ({ base: font(w, s, "Space Grotesk") });
  const mono = (w: number, s: number) => font(w, s, "JetBrains Mono");
  const chips: ChipStyle = { font: mono(700, 24), h: 60, pad: 24, gap: 14, r: 30, color: C.white, stroke: C.cyan, lw: 3, spacing: 1, upper: true, glow: C.cyan };

  function trace(ctx: Ctx, pts: [number, number][], color: string, alpha: number) {
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = color;
    ctx.shadowColor = color;
    ctx.shadowBlur = 12;
    ctx.lineWidth = 3;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    ctx.beginPath();
    pts.forEach(([x, y], k) => (k ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.stroke();
    const [ex, ey] = pts[pts.length - 1]!;
    ctx.globalAlpha = Math.min(1, alpha + 0.35);
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(ex, ey, 6, 0, TAU);
    ctx.fill();
    ctx.restore();
  }
  // Circuit traces stay near the edges (bottom band, top band, lower left) so the words stay clean.
  function traces(ctx: Ctx, seed: number, height: number) {
    const r = rng(seed);
    for (let k = 0; k < 10; k++) {
      const x = 440 + r() * 420;
      const y1 = height - (110 + r() * 140);
      const dir = r() > 0.5 ? 1 : -1;
      const run = 60 + r() * 220;
      const pts: [number, number][] = [[x, height], [x, y1], [x + dir * run, y1]];
      if (r() > 0.5) pts.push([x + dir * (run + 40), y1 - 40]);
      trace(ctx, pts, k % 4 === 0 ? C.pink : C.cyan, 0.25 + r() * 0.25);
    }
    for (let k = 0; k < 6; k++) {
      const x = 360 + r() * 340;
      const down = 30 + r() * 110;
      const dir = r() > 0.5 ? 1 : -1;
      const run = 40 + r() * 110;
      trace(ctx, [[x, 0], [x, down], [x + dir * run, down]], k % 3 === 0 ? C.pink : C.cyan, 0.2 + r() * 0.2);
    }
    for (let k = 0; k < 3; k++) {
      const y = height - 240 + r() * 110;
      const run = 70 + r() * 150;
      const jog = (r() > 0.5 ? 1 : -1) * (20 + r() * 30);
      trace(ctx, [[0, y], [run, y], [run + 30, y + jog], [run + 70, y + jog]], k === 1 ? C.pink : C.cyan, 0.2 + r() * 0.2);
    }
  }
  function chipArt(ctx: Ctx, x: number, y: number, s: number, text: string) {
    ctx.save();
    ctx.strokeStyle = C.cyan;
    ctx.lineWidth = 3;
    ctx.globalAlpha = 0.55;
    for (const k of [1, 3]) {
      const px = x + 40 + k * ((s - 80) / 5);
      ctx.beginPath();
      ctx.moveTo(px, y + s + 30);
      ctx.lineTo(px, H);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;
    ctx.shadowColor = C.cyan;
    ctx.shadowBlur = 30;
    ctx.lineWidth = 4;
    for (let k = 0; k < 6; k++) {
      const o = 40 + k * ((s - 80) / 5);
      for (const [a, b, c, d] of [[x + o, y - 30, x + o, y], [x + o, y + s, x + o, y + s + 30], [x - 30, y + o, x, y + o], [x + s, y + o, x + s + 30, y + o]] as const) {
        ctx.beginPath();
        ctx.moveTo(a, b);
        ctx.lineTo(c, d);
        ctx.stroke();
      }
    }
    rr(ctx, x, y, s, s, 24);
    ctx.fillStyle = "#0b0f1d";
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    rr(ctx, x + 40, y + 40, s - 80, s - 80, 14);
    ctx.strokeStyle = "rgba(255,46,147,0.8)";
    ctx.lineWidth = 3;
    ctx.stroke();
    ctx.save();
    ctx.fillStyle = C.white;
    const f = font(700, text.length > 4 ? 32 : 42, "Unbounded");
    ctx.font = f;
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText(clip(ctx, text, f, s - 100), x + s / 2, y + s / 2 + 2);
    ctx.restore();
  }

  return {
    id: "neon",
    name: "Neon",
    blurb: "Dark with glowing circuit lines",
    swatch: [C.bg, C.white, C.cyan],
    fonts: [
      { family: "Inter", file: "inter-800", weight: 800 },
      { family: "Unbounded", file: "unbounded-700", weight: 700 },
      ...[400, 500].map((w) => ({ family: "Space Grotesk", file: `space-grotesk-${w}`, weight: w })),
      ...[500, 700].map((w) => ({ family: "JetBrains Mono", file: `jetbrains-mono-${w}`, weight: w })),
    ],
    bg(ctx, info, frame) {
      ctx.fillStyle = C.bg;
      ctx.fillRect(0, 0, W, frame.height);
      const cy = frame.offsetY + H * 0.45;
      const g = ctx.createRadialGradient(W / 2, cy, 50, W / 2, cy, 820);
      g.addColorStop(0, "rgba(40,30,90,0.55)");
      g.addColorStop(1, "rgba(5,6,11,0)");
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, W, frame.height);
      traces(ctx, 7 + info.index * 13, frame.height);
    },
    chrome(ctx, info) {
      badge(ctx, info.brand, L, 76, { wordColor: C.white, fallback: "#e8323b", maxWord: 520 });
      if (info.counter) spaced(ctx, `[${String(info.index + 1).padStart(2, "0")}/${String(info.count).padStart(2, "0")}]`, R, 112, mono(700, 24), C.cyan, 2, "right");
      footer(ctx, info.brand, L, R, info.right, { handleFont: mono(500, 22), handleColor: C.body, rightFont: mono(700, 24), rightColor: C.white, siteColor: C.cyan, arrowColor: C.cyan, rightSpacing: 2, swipe: "SWIPE" });
    },
    content(ctx, s, info) {
      const o: DrawOptions = { color: C.white, accent: C.cyan, glow: C.cyan, glowBlur: 26 };
      if (s.kind === "cover") {
        if (has(s.kicker)) spaced(ctx, clip(ctx, `> ${s.kicker.toUpperCase().replace(/ /g, "_")}`, mono(700, 26), R - L, 1), L, 250, mono(700, 26), C.pink, 1);
        const y = put(ctx, fit(ctx, s.title, head, 92, 54, R - L, 5, { lh: 1.18, highlight: s.highlight }), L, 296, o);
        if (has(s.sub)) put(ctx, fit(ctx, s.sub, sg(500), 38, 28, 540, 3, { lh: 1.45 }), L, y + 40, { color: C.body });
        chipArt(ctx, 700, 840, 250, info.code);
      } else if (s.kind === "statement") {
        const parts: Part[] = [
          textPart(ctx, fit(ctx, s.title, head, 84, 52, R - L, 3, { lh: 1.2, highlight: s.highlight }), W / 2, { ...o, align: "center", accent: C.pink, glow: C.pink }),
          {
            gap: 50,
            h: 4,
            draw: (y) => {
              ctx.save();
              ctx.strokeStyle = C.cyan;
              ctx.lineWidth = 3;
              ctx.shadowColor = C.cyan;
              ctx.shadowBlur = 16;
              ctx.beginPath();
              ctx.moveTo(W / 2 - 160, y + 2);
              ctx.lineTo(W / 2 + 160, y + 2);
              ctx.stroke();
              ctx.restore();
            },
          },
        ];
        const c = chipsPart(ctx, s.tags, W / 2, R - L, chips, 46, "center");
        if (c) parts.push(c);
        if (has(s.sub)) parts.push(textPart(ctx, fit(ctx, s.sub, sg(400), 42, 30, R - L - 60, 4, { lh: 1.5 }), W / 2, { color: C.body, align: "center" }, 50));
        stack(parts, CT, CB, 0.46);
      } else if (s.kind === "list") {
        const parts: Part[] = [textPart(ctx, fit(ctx, s.title, head, 76, 50, R - L, 3, { lh: 1.2, highlight: s.highlight }), L, o)];
        s.items.forEach((it, k) => {
          const tt = fit(ctx, it.text, sg(500), 40, 28, R - L - 140, 2, { lh: 1.25 });
          const d = has(it.detail) ? fit(ctx, it.detail, sg(400), 30, 22, R - L - 140, 2, { lh: 1.4 }) : null;
          const inner = blockH(tt) + (d ? 8 + blockH(d) : 0);
          const part: Part = {
            gap: k ? 40 : 64,
            minGap: k ? 24 : 40,
            h: Math.max(70, inner),
            draw: (top) => {
              if (k) {
                ctx.save();
                ctx.strokeStyle = "rgba(25,227,255,0.35)";
                ctx.lineWidth = 2;
                ctx.beginPath();
                ctx.moveTo(L, top - part.gap / 2);
                ctx.lineTo(R, top - part.gap / 2);
                ctx.stroke();
                ctx.restore();
              }
              ctx.save();
              ctx.shadowColor = C.cyan;
              ctx.shadowBlur = 18;
              spaced(ctx, `[${String(info.listStart + k).padStart(2, "0")}]`, L, top + 34, mono(700, 30), C.cyan, 1);
              ctx.restore();
              const ty = put(ctx, tt, L + 140, top, { color: C.white });
              if (d) put(ctx, d, L + 140, ty + 8, { color: C.body });
            },
          };
          parts.push(part);
        });
        squeeze(parts, CB - CT);
        stack(parts, CT, CB, 0.46);
      } else {
        const rest: Part[] = [];
        if (has(s.sub)) rest.push(textPart(ctx, fit(ctx, s.sub, sg(500), 38, 28, R - L, 3, { lh: 1.45 }), L, { color: C.body }, 36));
        rest.push({ gap: 54, h: 90, draw: (top) => button(ctx, L, top, loudFollow(info.brand), { font: mono(700, 26), spacing: 1, h: 90, stroke: C.cyan, lw: 4, glow: C.cyan, color: C.white, arrow: C.cyan }) });
        const t = fit(ctx, s.title, head, 92, 52, R - L, 4, { lh: 1.18, maxH: CB - CT - partsSpace(rest) - 40, highlight: s.highlight });
        stack([textPart(ctx, t, L, o), ...rest], CT, CB, 0.46);
      }
    },
    photo: { head, accent: C.cyan, kicker: mono(700, 26), body: (s) => font(500, s, "Space Grotesk"), badge: "#e8323b", button: { font: mono(700, 26), fill: C.cyan, color: C.bg, arrow: C.bg } },
  };
})();

export const STYLES: Record<StyleId, StyleDef> = { notebook, blueprint, poster, chat, mint, app, neon };
export const STYLE_LIST: StyleDef[] = [notebook, blueprint, poster, chat, mint, app, neon];
