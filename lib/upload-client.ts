import { DIRECT_UPLOAD_MIN_BYTES, HASH_MAX_BYTES, uploadMimeType } from "@/lib/upload-rules";

/**
 * Uploads one file to the media library from the browser. Small files go through the app
 * (POST /api/media). Large ones go straight to storage (Vercel Blob or an S3/R2 bucket), because
 * Vercel refuses requests over 4.5 MB: the app issues a link for the file, the browser sends it there
 * with progress, and the app checks it and adds it to the library (lib/direct-upload). With local disk
 * storage (development) everything goes through the app.
 */
export type UploadMeta = { width?: number; height?: number; duration?: number };
export type UploadedAsset = { id: string; tags?: string; createdAt: string } & Record<string, unknown>;
export type UploadOutcome = { ok: true; asset: UploadedAsset; duplicate: boolean } | { ok: false; error: string };

export type UploadDeps = {
  fetch: typeof fetch;
  /** PUTs the file to a storage link; status 0 means the browser blocked or lost the request. */
  put: (url: string, file: Blob, headers: Record<string, string>, onProgress: (fraction: number) => void) => Promise<{ status: number }>;
  sha256: (file: Blob) => Promise<string>;
};

export const BLOCKED_BY_STORAGE =
  "The upload to file storage was blocked or cut off. Check your connection and try again. If it keeps happening with an S3 or R2 bucket, an administrator needs to allow uploads from this site in the bucket's CORS settings.";

async function readJson(res: Response): Promise<Record<string, unknown>> {
  return (await res.json().catch(() => ({}))) as Record<string, unknown>;
}

const errorOf = (json: Record<string, unknown>, fallback: string) => (typeof json.error === "string" ? json.error : fallback);

async function throughApp(file: File, opts: { folder?: string; meta?: UploadMeta }, deps: UploadDeps): Promise<UploadOutcome> {
  const form = new FormData();
  form.set("file", file);
  if (opts.folder) form.set("folder", opts.folder);
  for (const [k, v] of Object.entries(opts.meta ?? {})) if (v) form.set(k, String(v));
  const res = await deps.fetch("/api/media", { method: "POST", body: form });
  const json = await readJson(res);
  // A 413 without a message is Vercel refusing a request over 4.5 MB; the app's own 413s (a file over
  // its type's limit, no room left in file storage) explain themselves.
  if (!res.ok) return { ok: false, error: errorOf(json, res.status === 413 ? "File is too large to upload here." : "Upload failed") };
  return { ok: true, asset: json.asset as UploadedAsset, duplicate: !!json.duplicate };
}

/** Step 3 of a direct upload: the app checks the file that reached storage and adds it to the library. */
async function finishDirect(file: File, token: unknown, opts: { folder?: string; meta?: UploadMeta }, deps: UploadDeps): Promise<UploadOutcome> {
  const res = await deps.fetch("/api/media/direct/finish", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ token, fileName: file.name, folder: opts.folder, ...opts.meta }),
  });
  const json = await readJson(res);
  if (!res.ok) return { ok: false, error: errorOf(json, "Upload failed") };
  return { ok: true, asset: json.asset as UploadedAsset, duplicate: false };
}

export async function uploadMediaFile(
  file: File,
  opts: { folder?: string; meta?: UploadMeta; onProgress?: (fraction: number) => void } = {},
  deps: UploadDeps = browserUploadDeps(),
): Promise<UploadOutcome> {
  try {
    if (file.size <= DIRECT_UPLOAD_MIN_BYTES) return await throughApp(file, opts, deps);

    const sha256 = file.size <= HASH_MAX_BYTES ? await deps.sha256(file).catch(() => null) : null;
    const startRes = await deps.fetch("/api/media/direct/start", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ fileName: file.name, mimeType: uploadMimeType(file), sizeBytes: file.size, sha256 }),
    });
    const start = await readJson(startRes);
    if (!startRes.ok) return { ok: false, error: errorOf(start, "Upload failed") };
    // Local disk storage (development): the app takes the file itself.
    if (!start.direct) return await throughApp(file, opts, deps);
    if (start.duplicate) return { ok: true, asset: start.duplicate as UploadedAsset, duplicate: true };

    const put = await deps.put(String(start.uploadUrl), file, (start.headers as Record<string, string>) ?? {}, opts.onProgress ?? (() => {}));
    if (put.status === 0) {
      // The request was blocked, or only its reply was lost: the file may have reached storage anyway.
      // Asking the app to finish it once keeps such a file in the library instead of leaving it behind.
      const recovered = await finishDirect(file, start.token, opts, deps).catch(() => null);
      return recovered?.ok ? recovered : { ok: false, error: BLOCKED_BY_STORAGE };
    }
    if (put.status < 200 || put.status >= 300) return { ok: false, error: `The upload to file storage failed (${put.status}). Try again.` };
    return await finishDirect(file, start.token, opts, deps);
  } catch {
    return { ok: false, error: "Network error, please retry." };
  }
}

/** The real browser: XMLHttpRequest for upload progress, Web Crypto for the fingerprint. */
export function browserUploadDeps(): UploadDeps {
  return {
    fetch: (input, init) => fetch(input, init),
    put: (url, file, headers, onProgress) =>
      new Promise((resolve) => {
        const xhr = new XMLHttpRequest();
        xhr.open("PUT", url);
        for (const [k, v] of Object.entries(headers)) xhr.setRequestHeader(k, v);
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) onProgress(e.loaded / e.total);
        };
        xhr.onload = () => resolve({ status: xhr.status });
        xhr.onerror = () => resolve({ status: 0 });
        xhr.onabort = () => resolve({ status: 0 });
        xhr.send(file);
      }),
    sha256: async (file) => {
      const digest = await crypto.subtle.digest("SHA-256", await file.arrayBuffer());
      return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
    },
  };
}
