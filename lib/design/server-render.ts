import "server-only";
import path from "node:path";
import { GlobalFonts, createCanvas } from "@napi-rs/canvas";
import { frameFor, renderSlide } from "./render";
import { STYLES } from "./styles";
import type { Ctx } from "./draw";
import type { Design } from "./types";

/**
 * Draws designs on the server (the same drawing code as the in-browser Photo maker), so automation
 * can make a branded photo for a post with nobody in the app. Uses @napi-rs/canvas (Skia).
 */
let fontsReady = false;

export function registerFonts() {
  if (fontsReady) return;
  const dir = path.join(process.cwd(), "public", "fonts");
  const seen = new Set<string>();
  for (const style of Object.values(STYLES)) {
    for (const f of style.fonts) {
      if (seen.has(f.file)) continue;
      seen.add(f.file);
      GlobalFonts.registerFromPath(path.join(dir, `${f.file}.woff2`), f.family);
    }
  }
  fontsReady = true;
}

/** One slide of a design as a JPEG (no photo slides: they need images from the library). */
export function renderSlideJpeg(design: Design, index = 0, quality = 92): Buffer {
  registerFonts();
  const { width, height } = frameFor(design);
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d") as unknown as Ctx;
  renderSlide(ctx, design, index);
  return canvas.toBuffer("image/jpeg", quality);
}
