/**
 * Upload rules shared by the browser and the server (no server imports).
 */
export const ALLOWED_MIME: Record<string, { kind: "image" | "video"; ext: string; maxMB: number }> = {
  "image/jpeg": { kind: "image", ext: "jpg", maxMB: 20 },
  "image/png": { kind: "image", ext: "png", maxMB: 20 },
  "image/webp": { kind: "image", ext: "webp", maxMB: 20 },
  "image/gif": { kind: "image", ext: "gif", maxMB: 15 },
  "video/mp4": { kind: "video", ext: "mp4", maxMB: 300 },
  "video/quicktime": { kind: "video", ext: "mov", maxMB: 300 },
};

/**
 * Files bigger than this go straight from the browser to the storage bucket: Vercel refuses requests
 * over 4.5 MB, so they can't pass through the app. Smaller files keep going through the app, which
 * works even before the bucket allows browser uploads.
 */
export const DIRECT_UPLOAD_MIN_BYTES = 4_000_000;

/** The browser fingerprints files up to this size, so a file already in the library isn't uploaded again. */
export const HASH_MAX_BYTES = 50 * 1024 * 1024;

const BY_EXTENSION: Record<string, string> = { jpg: "image/jpeg", jpeg: "image/jpeg", png: "image/png", webp: "image/webp", gif: "image/gif", mp4: "video/mp4", mov: "video/quicktime" };

/** The file's type as the browser reports it, or from its extension when the browser doesn't know. */
export function uploadMimeType(file: { name: string; type: string }): string {
  return file.type || BY_EXTENSION[file.name.split(".").pop()?.toLowerCase() ?? ""] || "";
}
