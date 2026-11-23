import { IG_LIMITS } from "@/lib/integrations/instagram-parse";
import { frameFor, renderSlide, type Images } from "./render";
import { WIDTH, PAGE_HEIGHT, type Design } from "./types";

export const FPS = 30;
/** Seconds one scene takes to fade into the next. */
export const FADE = 0.45;
export const SCENE_SECONDS = [2, 3, 4, 5, 6] as const;
/** Instagram refuses videos shorter than this, and the app won't schedule them. */
export const MIN_VIDEO_SECONDS = IG_LIMITS.reelMinSeconds;

export const videoDuration = (scenes: number, seconds: number) => scenes * seconds;

/**
 * Scene lengths to offer: none that would make the video too short (2 seconds with one scene).
 * The chosen one always stays, so the control still shows it after scenes are removed.
 */
export const sceneSecondsChoices = (scenes: number, chosen: number) => SCENE_SECONDS.filter((s) => s === chosen || videoDuration(scenes, s) >= MIN_VIDEO_SECONDS);

/** Problems that stop a video being made, in plain words (designProblems covers the scenes' words). */
export function videoProblems(scenes: number, seconds: number): string[] {
  if (videoDuration(scenes, seconds) >= MIN_VIDEO_SECONDS) return [];
  return [`Videos need to be at least ${MIN_VIDEO_SECONDS} seconds long. Add a scene or make each scene longer.`];
}

export type VisibleScene = { index: number; local: number; alpha: number };

/**
 * The scenes on screen at time `t`, bottom first. Scene i fades in over the last FADE seconds of
 * scene i-1, so a video of n scenes of `seconds` each lasts n × seconds.
 */
export function scenesAt(t: number, n: number, seconds: number): VisibleScene[] {
  const out: VisibleScene[] = [];
  const total = n * seconds;
  const time = Math.min(Math.max(t, 0), total);
  for (let i = 0; i < n; i++) {
    const start = i === 0 ? 0 : i * seconds - FADE;
    const end = i === n - 1 ? total + 1e-9 : (i + 1) * seconds;
    if (time < start || time >= end) continue;
    out.push({ index: i, local: time - start, alpha: i === 0 ? 1 : Math.min(1, (time - start) / FADE) });
  }
  return out;
}

const easeOut = (x: number) => 1 - Math.pow(1 - x, 3);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** Makes an offscreen canvas: a browser canvas by default, a Skia canvas on the server. */
export type MakeCanvas = (w: number, h: number) => HTMLCanvasElement;

const browserCanvas: MakeCanvas = (w, h) => {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  return c;
};

/**
 * Draws video frames. Each scene is drawn once as a still background (with badge and footer) and a
 * transparent layer of words; frames move and fade those layers, so a frame costs a few image copies.
 * Only the scenes on screen are kept, which keeps memory low on phones.
 */
export class VideoComposer {
  private cache = new Map<number, { back: HTMLCanvasElement | null; chrome: HTMLCanvasElement; front: HTMLCanvasElement }>();

  constructor(
    private design: Design,
    private seconds: number,
    private images: Images,
    private makeCanvas: MakeCanvas = browserCanvas,
  ) {}

  get duration() {
    return videoDuration(this.design.slides.length, this.seconds);
  }

  get frameCount() {
    return Math.max(1, Math.round(this.duration * FPS));
  }

  private layers(i: number) {
    let l = this.cache.get(i);
    if (!l) {
      const { width, height } = frameFor(this.design);
      const photo = this.design.slides[i]?.kind === "photo";
      let back: HTMLCanvasElement | null = null;
      if (!photo) {
        back = this.makeCanvas(width, height);
        renderSlide(back.getContext("2d")!, this.design, i, { layer: "bg", images: this.images });
      }
      // Badge and footer on their own layer: the background moves, they stay exactly where they are.
      const chrome = this.makeCanvas(width, height);
      renderSlide(chrome.getContext("2d")!, this.design, i, { layer: "chrome", images: this.images });
      const front = this.makeCanvas(WIDTH, PAGE_HEIGHT);
      renderSlide(front.getContext("2d")!, this.design, i, { layer: "front", images: this.images });
      l = { back, chrome, front };
      this.cache.set(i, l);
    }
    return l;
  }

  /** Draws the frame at `t` seconds onto a context the size of the design. */
  draw(ctx: CanvasRenderingContext2D, t: number) {
    const { width, height, offsetY } = frameFor(this.design);
    const visible = scenesAt(t, this.design.slides.length, this.seconds);
    const keep = new Set(visible.map((v) => v.index));
    for (const k of [...this.cache.keys()]) if (!keep.has(k) && !keep.has(k - 1)) this.cache.delete(k);
    const span = this.seconds + FADE;
    // Three passes: moving backgrounds, then the still badge and footer (so a crossfade never shows two
    // badges or dims them), then the words.
    for (const v of visible) {
      const l = this.layers(v.index);
      const progress = clamp01(v.local / span);
      // Scenes alternate the way their background drifts, so cuts read as movement, not a slideshow.
      const dir = v.index % 2 === 0 ? 1 : -1;
      ctx.save();
      ctx.globalAlpha = v.alpha;
      if (l.back) {
        // A push-in with a sideways drift keeps a still background alive; an incoming scene also slides
        // in from the side it drifts towards and settles from a slightly larger size.
        const enter = 1 - v.alpha;
        const z = 1.02 + 0.06 * progress + 0.04 * enter;
        const dx = dir * width * (0.018 * (progress - 0.5) + 0.07 * enter);
        ctx.drawImage(l.back, (width - width * z) / 2 + dx, (height - height * z) / 2, width * z, height * z);
      } else {
        renderSlide(ctx, this.design, v.index, { layer: "bg", images: this.images, photoZoom: 1 + 0.08 * progress, photoPan: { x: -0.5 + progress, y: -0.3 + 0.6 * progress } });
      }
      ctx.restore();
    }
    for (const v of visible) {
      ctx.save();
      ctx.globalAlpha = v.alpha;
      ctx.drawImage(this.layers(v.index).chrome, 0, 0);
      ctx.restore();
    }
    for (const v of visible) {
      const l = this.layers(v.index);
      ctx.save();
      // The first scene starts complete, because the first frame is the video's cover. Later scenes'
      // words are revealed top to bottom, line by line, as they rise into place once the outgoing words
      // have gone, so two sets of words never overlap.
      const p = v.index === 0 ? 1 : easeOut(clamp01((v.local - 0.25) / 0.6));
      const wipe = v.index === 0 ? 1 : easeOut(clamp01((v.local - 0.25) / 0.95));
      const leaving = visible.some((o) => o.index > v.index);
      const out = leaving ? 1 - clamp01((t - ((v.index + 1) * this.seconds - FADE)) / (FADE * 0.6)) : 1;
      ctx.globalAlpha = v.alpha * p * out;
      // A slight scale on the cover's words keeps the opening frame moving without changing the cover.
      const breathe = v.index === 0 ? 1 + 0.015 * Math.sin(Math.min(1, v.local / this.seconds) * Math.PI) : 1;
      const y = offsetY + (1 - p) * 56 - (1 - out) * 36;
      if (wipe < 1) {
        ctx.beginPath();
        ctx.rect(0, y, WIDTH, PAGE_HEIGHT * wipe);
        ctx.clip();
      }
      if (breathe !== 1) {
        ctx.translate(WIDTH / 2, y + PAGE_HEIGHT / 2);
        ctx.scale(breathe, breathe);
        ctx.drawImage(l.front, -WIDTH / 2, -PAGE_HEIGHT / 2);
      } else {
        ctx.drawImage(l.front, 0, y);
      }
      ctx.restore();
    }
  }

  dispose() {
    this.cache.clear();
  }
}
