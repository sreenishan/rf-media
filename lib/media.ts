import "server-only";
import path from "node:path";
import { createHash } from "node:crypto";
import { mkdir, open, readFile, stat, unlink, writeFile } from "node:fs/promises";
import { DeleteObjectCommand, GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { env } from "@/lib/env";
import { signValue, verifySignedValue } from "@/lib/crypto";
import { blobDelete, blobDownloadUrl, blobPut, blobRead, blobSize, blobUploadLink } from "@/lib/blob-storage";
import { ALLOWED_MIME } from "@/lib/upload-rules";

export { ALLOWED_MIME };

/**
 * Object storage for uploaded media. Local disk in development (STORAGE_DRIVER=local). In
 * staging/production, a private Vercel Blob store (STORAGE_DRIVER=vercel-blob, lib/blob-storage) or
 * any S3-compatible bucket (STORAGE_DRIVER=s3: AWS S3, Cloudflare R2, Backblaze B2…).
 * Keys are namespaced by workspace. Files are never public: /api/media/[id] checks workspace
 * membership before serving one. Platforms that download a post's media themselves (Instagram,
 * Facebook) get an expiring link (temporaryPublicUrl).
 */
const ROOT = path.join(process.cwd(), "storage", "media");
const vercelBlob = env.STORAGE_DRIVER === "vercel-blob";
/** Storage outside the app's server, which the browser and platforms reach through signed links. */
const remote = env.STORAGE_DRIVER === "s3" || vercelBlob;

let s3: S3Client | null = null;
function bucket() {
  if (!env.S3_BUCKET || !env.S3_ACCESS_KEY_ID || !env.S3_SECRET_ACCESS_KEY) throw new Error("S3 storage is not configured");
  s3 ??= new S3Client({
    region: env.S3_REGION,
    endpoint: env.S3_ENDPOINT,
    forcePathStyle: env.S3_FORCE_PATH_STYLE,
    credentials: { accessKeyId: env.S3_ACCESS_KEY_ID, secretAccessKey: env.S3_SECRET_ACCESS_KEY },
    // Optional checksums off: a presigned upload link is signed before the file exists, so the SDK's
    // default would sign an empty file's checksum and the upload would fail. Many S3-compatible
    // stores (R2, B2) also accept only some of the newer checksums. Data still travels over TLS.
    requestChecksumCalculation: "WHEN_REQUIRED",
    responseChecksumValidation: "WHEN_REQUIRED",
  });
  return { client: s3, name: env.S3_BUCKET };
}
const objectKey = (rel: string) => `media/${rel}`;
const isS3NotFound = (err: unknown) => {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e.name === "NotFound" || e.name === "NoSuchKey" || e.$metadata?.httpStatusCode === 404;
};

/** False when STORAGE_DRIVER=none: the UI hides uploads and explains why. */
export const uploadsEnabled = env.STORAGE_DRIVER !== "none";

/** Uploads straight from the browser need remote storage (local disk is only reachable through the app). */
export const directUploadsEnabled = remote;

/**
 * With remote storage, the browser is sent to a signed link to view a file instead of the app passing
 * the file on: Vercel limits what the app can send to 4.5 MB, and videos need range requests to play.
 */
export const viewsByLink = remote;

/** Where an uploaded file is stored (MediaAsset.storagePath): in its workspace's folder, named by its ID. */
export const uploadPath = (workspaceId: string, id: string, ext: string) => path.posix.join(workspaceId, `${id}.${ext}`);

export async function putObject(workspaceId: string, id: string, ext: string, data: Buffer, contentType?: string) {
  return putObjectAt(uploadPath(workspaceId, id, ext), data, contentType);
}

/** Writes a file at a storage path (relative, as stored in MediaAsset.storagePath). */
export async function putObjectAt(rel: string, data: Buffer, contentType?: string) {
  if (!uploadsEnabled) throw new Error("File storage is not configured");
  if (rel.includes("..")) throw new Error("Invalid path");
  if (vercelBlob) {
    await blobPut(objectKey(rel), data, contentType);
    return rel;
  }
  if (env.STORAGE_DRIVER === "s3") {
    const { client, name } = bucket();
    await client.send(new PutObjectCommand({ Bucket: name, Key: objectKey(rel), Body: data, ContentType: contentType }));
    return rel;
  }
  const abs = path.join(ROOT, rel);
  if (!abs.startsWith(ROOT)) throw new Error("Invalid path");
  await mkdir(path.dirname(abs), { recursive: true });
  await writeFile(abs, data);
  return rel;
}

/** Where a converted copy of an upload is kept (e.g. the JPEG Instagram needs), next to the original. */
export const variantPath = (storagePath: string, variant: string, ext: string) => `${storagePath.replace(/\.[^./]+$/, "")}.${variant}.${ext}`;

/**
 * A temporary link anyone can open, for platforms that download media themselves (Instagram fetches
 * photos and videos from a URL) and for viewing files in the app. With Vercel Blob or S3/R2 it's a
 * signed link straight to storage, which stays private. On local disk it's a signed link to
 * /api/media-link, which a platform can only reach when APP_URL is public (a tunnel).
 */
export async function temporaryPublicUrl(rel: string, ttlSeconds = 2 * 3600): Promise<string> {
  if (rel.includes("..")) throw new Error("Invalid path");
  if (!uploadsEnabled) throw new Error("File storage is not configured");
  if (vercelBlob) return blobDownloadUrl(objectKey(rel), ttlSeconds);
  if (env.STORAGE_DRIVER === "s3") {
    const { client, name } = bucket();
    return getSignedUrl(client, new GetObjectCommand({ Bucket: name, Key: objectKey(rel) }), { expiresIn: ttlSeconds });
  }
  const expires = Math.floor(Date.now() / 1000) + ttlSeconds;
  const url = new URL("/api/media-link", env.APP_URL);
  url.searchParams.set("p", rel);
  url.searchParams.set("e", String(expires));
  url.searchParams.set("s", signValue("media-link", `${rel}\n${expires}`));
  return url.toString();
}

/**
 * A link the browser can PUT one file to, straight into storage, and the headers to send with it.
 * With S3/R2 the file's exact size is part of the signature, so a different file can't be sent with
 * it. With Vercel Blob the link accepts only this file type, at most this size, and can't replace a
 * file already there.
 */
export async function presignedUpload(
  rel: string,
  contentType: string,
  sizeBytes: number,
  ttlSeconds = 15 * 60,
): Promise<{ url: string; headers: Record<string, string> }> {
  if (rel.includes("..")) throw new Error("Invalid path");
  if (!directUploadsEnabled) throw new Error("Direct uploads need Vercel Blob or S3 storage");
  if (vercelBlob) return blobUploadLink(objectKey(rel), contentType, sizeBytes, ttlSeconds);
  const { client, name } = bucket();
  const url = await getSignedUrl(client, new PutObjectCommand({ Bucket: name, Key: objectKey(rel), ContentType: contentType, ContentLength: sizeBytes }), { expiresIn: ttlSeconds });
  return { url, headers: { "Content-Type": contentType } };
}

/** A stored file's size, or null when there's no file at that path. */
export async function objectSize(rel: string): Promise<number | null> {
  if (rel.includes("..") || !uploadsEnabled) return null;
  if (vercelBlob) return blobSize(objectKey(rel));
  if (env.STORAGE_DRIVER === "s3") {
    const { client, name } = bucket();
    try {
      const head = await client.send(new HeadObjectCommand({ Bucket: name, Key: objectKey(rel) }));
      return head.ContentLength ?? null;
    } catch (err) {
      if (isS3NotFound(err)) return null;
      throw err;
    }
  }
  const abs = path.join(ROOT, rel);
  if (!abs.startsWith(ROOT)) return null;
  return stat(abs).then((s) => s.size, () => null);
}

/** The first `bytes` of a stored file, enough to check its type and read an image's size without downloading it all. */
export async function readObjectStart(rel: string, bytes: number): Promise<Buffer> {
  if (rel.includes("..")) throw new Error("Invalid path");
  if (!uploadsEnabled) throw new Error("File storage is not configured");
  if (vercelBlob) return blobRead(objectKey(rel), bytes);
  if (env.STORAGE_DRIVER === "s3") {
    const { client, name } = bucket();
    const res = await client.send(new GetObjectCommand({ Bucket: name, Key: objectKey(rel), Range: `bytes=0-${bytes - 1}` }));
    if (!res.Body) throw new Error("Object not found");
    return Buffer.from(await res.Body.transformToByteArray()).subarray(0, bytes);
  }
  const abs = path.join(ROOT, rel);
  if (!abs.startsWith(ROOT)) throw new Error("Invalid path");
  const file = await open(abs, "r");
  try {
    const buf = Buffer.alloc(bytes);
    const { bytesRead } = await file.read(buf, 0, bytes, 0);
    return buf.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}

/** Checks a signed local media link. Returns the storage path, or null when the link is invalid or expired. */
export function verifyMediaLink(p: string | null, e: string | null, s: string | null, now = Date.now()): string | null {
  if (!p || !e || !s || p.includes("..") || !/^\d{1,12}$/.test(e) || Number(e) * 1000 < now) return null;
  return verifySignedValue("media-link", `${p}\n${e}`, s) ? p : null;
}

export async function getObject(rel: string): Promise<Buffer> {
  if (rel.includes("..")) throw new Error("Invalid path");
  if (!uploadsEnabled) throw new Error("File storage is not configured");
  if (vercelBlob) return blobRead(objectKey(rel));
  if (env.STORAGE_DRIVER === "s3") {
    const { client, name } = bucket();
    const res = await client.send(new GetObjectCommand({ Bucket: name, Key: objectKey(rel) }));
    if (!res.Body) throw new Error("Object not found");
    return Buffer.from(await res.Body.transformToByteArray());
  }
  const abs = path.join(ROOT, rel);
  if (!abs.startsWith(ROOT)) throw new Error("Invalid path");
  return readFile(abs);
}

/**
 * Deletes a stored file. One that's already gone counts as deleted. Any other failure (storage down,
 * rate limited, timed out) is thrown, so the caller can try again later instead of losing track of
 * a file that's still taking up space (lib/media-cleanup).
 */
export async function removeObject(rel: string) {
  if (rel.includes("..") || !uploadsEnabled) return;
  if (vercelBlob) return blobDelete(objectKey(rel));
  if (env.STORAGE_DRIVER === "s3") {
    const { client, name } = bucket();
    try {
      await client.send(new DeleteObjectCommand({ Bucket: name, Key: objectKey(rel) }), { abortSignal: AbortSignal.timeout(15_000) });
    } catch (err) {
      if (!isS3NotFound(err)) throw err;
    }
    return;
  }
  const abs = path.join(ROOT, rel);
  if (!abs.startsWith(ROOT)) return;
  await unlink(abs).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== "ENOENT") throw err;
  });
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
