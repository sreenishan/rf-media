import "server-only";
import { mkdir, readFile, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";

/**
 * Local-disk object storage for development. In staging/production replace `put/get/remove`
 * with an S3-compatible bucket (same interface) — paths are already namespaced by workspace.
 */
const ROOT = path.join(process.cwd(), "storage", "media");

export const ALLOWED_MIME: Record<string, { kind: "image" | "video"; ext: string; maxMB: number }> = {
  "image/jpeg": { kind: "image", ext: "jpg", maxMB: 20 },
  "image/png": { kind: "image", ext: "png", maxMB: 20 },
  "image/webp": { kind: "image", ext: "webp", maxMB: 20 },
  "image/gif": { kind: "image", ext: "gif", maxMB: 15 },
  "video/mp4": { kind: "video", ext: "mp4", maxMB: 300 },
  "video/quicktime": { kind: "video", ext: "mov", maxMB: 300 },
};

export async function putObject(workspaceId: string, id: string, ext: string, data: Buffer) {
  const rel = path.posix.join(workspaceId, `${id}.${ext}`);
  const abs = path.join(ROOT, rel);
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, data);
  return rel;
}

export async function getObject(rel: string) {
  const abs = path.join(ROOT, rel);
  if (!abs.startsWith(ROOT)) throw new Error("Invalid path");
  return readFile(abs);
}

export async function removeObject(rel: string) {
  const abs = path.join(ROOT, rel);
  if (!abs.startsWith(ROOT)) return;
  await unlink(abs).catch(() => undefined);
}

export const sha256Buffer = (b: Buffer) => createHash("sha256").update(b).digest("hex");

/** Verify the file's magic bytes match the claimed type (don't trust the browser's MIME). */
export function sniffMime(b: Buffer): string | null {
  if (b.length < 12) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return "image/png";
  if (b.subarray(0, 4).toString("ascii") === "RIFF" && b.subarray(8, 12).toString("ascii") === "WEBP") return "image/webp";
  if (b.subarray(0, 3).toString("ascii") === "GIF") return "image/gif";
  if (b.subarray(4, 8).toString("ascii") === "ftyp") return b.subarray(8, 10).toString("ascii") === "qt" ? "video/quicktime" : "video/mp4";
  return null;
}

/** Image dimensions from headers (PNG, GIF, JPEG, WebP). Returns null when unknown. */
export function imageSize(b: Buffer): { width: number; height: number } | null {
  const mime = sniffMime(b);
  if (mime === "image/png") return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
  if (mime === "image/gif") return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) };
  if (mime === "image/webp") {
    const chunk = b.subarray(12, 16).toString("ascii");
    if (chunk === "VP8X") return { width: 1 + b.readUIntLE(24, 3), height: 1 + b.readUIntLE(27, 3) };
    if (chunk === "VP8 ") return { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff };
    if (chunk === "VP8L") {
      const bits = b.readUInt32LE(21);
      return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 };
    }
  }
  if (mime === "image/jpeg") {
    let i = 2;
    while (i < b.length - 9) {
      if (b[i] !== 0xff) return null;
      const marker = b[i + 1]!;
      const len = b.readUInt16BE(i + 2);
      if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
        return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
      }
      i += 2 + len;
    }
  }
  return null;
}

/** Closest named aspect ratio, for platform validation. */
export function aspectLabel(width?: number | null, height?: number | null): string | null {
  if (!width || !height) return null;
  const r = width / height;
  const known: [string, number][] = [["1:1", 1], ["4:5", 0.8], ["2:3", 2 / 3], ["9:16", 9 / 16], ["16:9", 16 / 9], ["1.91:1", 1.91], ["3:4", 0.75], ["4:3", 4 / 3]];
  const best = known.reduce((a, b) => (Math.abs(b[1] - r) < Math.abs(a[1] - r) ? b : a));
  return Math.abs(best[1] - r) / best[1] < 0.03 ? best[0] : `${width}×${height}`;
}
