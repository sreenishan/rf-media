import "server-only";
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { createCanvas } from "@napi-rs/canvas";
import ffmpegStatic from "ffmpeg-static";
import { registerFonts } from "./server-render";
import { frameFor } from "./render";
import { VideoComposer, type MakeCanvas } from "./video";
import type { Design } from "./types";

/**
 * Makes a design's video on the server, with nobody in the app: the same scenes and motion as the
 * in-browser Video maker, drawn with Skia and encoded to H.264 MP4 by ffmpeg. 720 × 1280 at 24 fps
 * keeps a 12-second Reel to a few seconds of work, inside a scheduler run.
 */
export const SERVER_VIDEO_WIDTH = 720;
export const SERVER_VIDEO_FPS = 24;

const skiaCanvas: MakeCanvas = (w, h) => createCanvas(w, h) as unknown as HTMLCanvasElement;

/** Where ffmpeg is: the binary ffmpeg-static downloads for this machine, or FFMPEG_PATH. */
export function ffmpegPath(): string | null {
  const fromEnv = process.env.FFMPEG_PATH;
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  return ffmpegStatic && existsSync(ffmpegStatic) ? ffmpegStatic : null;
}

export type ServerVideo = { mp4: Buffer; width: number; height: number; seconds: number };

export async function renderVideoMp4(design: Design, secondsPerScene: number, opts: { width?: number; fps?: number } = {}): Promise<ServerVideo> {
  const bin = ffmpegPath();
  if (!bin) throw new Error("Video making isn't available on this server (ffmpeg is missing).");
  registerFonts();
  const fps = opts.fps ?? SERVER_VIDEO_FPS;
  const frame = frameFor(design);
  const scale = (opts.width ?? SERVER_VIDEO_WIDTH) / frame.width;
  // H.264 needs even sizes.
  const width = Math.round((frame.width * scale) / 2) * 2;
  const height = Math.round((frame.height * scale) / 2) * 2;
  const composer = new VideoComposer(design, secondsPerScene, new Map(), skiaCanvas);
  const frames = Math.max(1, Math.round(composer.duration * fps));
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  const out = path.join(os.tmpdir(), `rf-video-${randomUUID()}.mp4`);

  const ff = spawn(
    bin,
    [
      "-hide_banner", "-loglevel", "error", "-y",
      "-f", "rawvideo", "-pix_fmt", "rgba", "-s", `${width}x${height}`, "-r", String(fps), "-i", "-",
      "-c:v", "libx264", "-preset", "veryfast", "-crf", "21", "-pix_fmt", "yuv420p", "-profile:v", "high",
      "-g", String(fps * 2), "-movflags", "+faststart", "-an", out,
    ],
    { stdio: ["pipe", "ignore", "pipe"] },
  );
  let stderr = "";
  ff.stderr.on("data", (d: Buffer) => {
    stderr = (stderr + d.toString()).slice(-2000);
  });
  const finished = new Promise<void>((resolve, reject) => {
    ff.on("error", reject);
    ff.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`ffmpeg failed (${code}): ${stderr.trim()}`))));
  });
  // A write error (ffmpeg exited early) surfaces through `finished`.
  ff.stdin.on("error", () => undefined);

  try {
    for (let i = 0; i < frames; i++) {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, width, height);
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      composer.draw(ctx as unknown as CanvasRenderingContext2D, i / fps);
      const pixels = ctx.getImageData(0, 0, width, height).data;
      if (!ff.stdin.write(Buffer.from(pixels.buffer, pixels.byteOffset, pixels.byteLength))) {
        await new Promise<void>((r) => ff.stdin.once("drain", () => r()));
      }
      if (ff.exitCode !== null) break;
    }
    ff.stdin.end();
    await finished;
    return { mp4: await readFile(out), width, height, seconds: frames / fps };
  } finally {
    composer.dispose();
    if (ff.exitCode === null) ff.kill();
    await rm(out, { force: true });
  }
}
