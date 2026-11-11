import { muxMp4, type EncodedSample } from "./mp4";
import { FPS, VideoComposer } from "./video";
import { frameFor, type Images } from "./render";
import type { Design } from "./types";

export const VIDEO_UNSUPPORTED = "This browser can't make MP4 videos. Please use the latest Chrome, Edge or Safari on a computer.";

// H.264 High, Main and Baseline at level 4.0 (enough for 1080×1920 at 30 fps), most capable first.
const CODECS = ["avc1.640028", "avc1.4d0028", "avc1.42e028"];

export async function pickEncoderConfig(width: number, height: number): Promise<VideoEncoderConfig | null> {
  if (typeof window === "undefined" || typeof VideoEncoder === "undefined" || typeof VideoFrame === "undefined") return null;
  for (const codec of CODECS) {
    for (const hardwareAcceleration of ["no-preference", "prefer-software"] as HardwareAcceleration[]) {
      const config: VideoEncoderConfig = {
        codec,
        width,
        height,
        bitrate: Math.round(width * height * FPS * 0.12),
        bitrateMode: "variable",
        framerate: FPS,
        hardwareAcceleration,
        latencyMode: "quality",
        avc: { format: "avc" },
      };
      try {
        const s = await VideoEncoder.isConfigSupported(config);
        if (s.supported) return { ...config, ...s.config };
      } catch {
        // Try the next one.
      }
    }
  }
  return null;
}

export async function canMakeVideo(): Promise<boolean> {
  return (await pickEncoderConfig(1080, 1920)) !== null;
}

function bytesOf(src: AllowSharedBufferSource): Uint8Array {
  return ArrayBuffer.isView(src) ? new Uint8Array(src.buffer, src.byteOffset, src.byteLength).slice() : new Uint8Array(src as ArrayBuffer).slice();
}

const pause = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function encodeWith(config: VideoEncoderConfig, design: Design, seconds: number, images: Images, onProgress: (f: number) => void, signal?: AbortSignal): Promise<Blob> {
  const { width, height } = frameFor(design);
  const composer = new VideoComposer(design, seconds, images);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext("2d", { alpha: false })!;
  const samples: EncodedSample[] = [];
  let avcC: Uint8Array | null = null;
  let failure: unknown = null;
  const encoder = new VideoEncoder({
    output: (chunk, meta) => {
      if (!avcC && meta?.decoderConfig?.description) avcC = bytesOf(meta.decoderConfig.description);
      const data = new Uint8Array(chunk.byteLength);
      chunk.copyTo(data);
      samples.push({ data, timestamp: chunk.timestamp, key: chunk.type === "key" });
    },
    error: (e) => {
      failure = e;
    },
  });
  try {
    encoder.configure(config);
    const total = composer.frameCount;
    for (let i = 0; i < total; i++) {
      if (signal?.aborted) throw new DOMException("Cancelled", "AbortError");
      if (failure) throw failure;
      ctx.fillStyle = "#000000";
      ctx.fillRect(0, 0, width, height);
      composer.draw(ctx, i / FPS);
      const frame = new VideoFrame(canvas, { timestamp: Math.round((i * 1e6) / FPS), duration: Math.round(1e6 / FPS) });
      // A key frame every two seconds keeps the file seekable.
      encoder.encode(frame, { keyFrame: i % (FPS * 2) === 0 });
      frame.close();
      while (encoder.encodeQueueSize > 4) await pause(4);
      onProgress(((i + 1) / total) * 0.97);
      if (i % 8 === 0) await pause(0);
    }
    await encoder.flush();
    if (failure) throw failure;
  } finally {
    if (encoder.state !== "closed") encoder.close();
    composer.dispose();
  }
  if (!avcC) throw new Error("The video encoder didn't start. Please try again.");
  const mp4 = muxMp4({ width, height, fps: FPS, avcC, samples });
  onProgress(1);
  return new Blob([mp4 as BlobPart], { type: "video/mp4" });
}

/** Makes an MP4 of the design in the browser. Fonts and photos must already be loaded. */
export async function encodeVideo(design: Design, seconds: number, images: Images, onProgress: (fraction: number) => void, signal?: AbortSignal): Promise<Blob> {
  const { width, height } = frameFor(design);
  const config = await pickEncoderConfig(width, height);
  if (!config) throw new Error(VIDEO_UNSUPPORTED);
  try {
    return await encodeWith(config, design, seconds, images, onProgress, signal);
  } catch (err) {
    // Some encoders reorder frames for quality; ask for low-latency output, which never does.
    if (err instanceof Error && err.message === "REORDERED") return encodeWith({ ...config, latencyMode: "realtime" }, design, seconds, images, onProgress, signal);
    throw err;
  }
}

/** Saves a file to the computer. */
export function downloadFile(file: Blob, name: string) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
