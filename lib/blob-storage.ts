import "server-only";
import { BlobNotFoundError, del, get, head, issueSignedToken, parseStoreIdFromDelegationToken, presignUrl, put, type IssuedSignedToken } from "@vercel/blob";

/**
 * Vercel Blob storage (STORAGE_DRIVER=vercel-blob): a private Blob store connected to the Vercel
 * project. It's free on the Hobby plan within its monthly limits (1 GB stored, 10 GB downloaded,
 * 2,000 uploads, 10,000 uncached reads) and never charges: past a limit, Vercel pauses the store.
 * lib/storage-quota keeps uploads under the storage limits and the monthly upload allowance, and
 * lib/media-cleanup makes sure files the app stops using are deleted.
 *
 * Files stay private. Platforms that download a post's media (Instagram, Facebook) and the browser
 * get a link signed for one file, which expires. The browser uploads a large file to a link signed
 * for that one new file.
 *
 * Credentials come from the environment, read by the SDK itself: on Vercel, the project's OIDC token
 * with BLOB_STORE_ID (both added when the store is connected to the project); elsewhere (local
 * development, Docker), BLOB_READ_WRITE_TOKEN.
 */
const access = "private" as const;

/** The Blob API version @vercel/blob 2.9 sends with its own requests, including browser uploads. */
const BLOB_API_VERSION = "13";

// The SDK retries a failed request up to 10 times, waiting longer each time, which would outlast a
// 60-second job run. Jobs that fail are retried later anyway.
process.env.VERCEL_BLOB_RETRIES ??= "2";

const timeout = (seconds: number) => AbortSignal.timeout(seconds * 1000);
const DAY_MS = 24 * 3600_000;
/** Vercel's limit for how long a signing key lasts. */
const MAX_KEY_MS = 7 * DAY_MS;

export async function blobPut(pathname: string, data: Buffer, contentType?: string): Promise<void> {
  // Paths are unique per upload, and a converted copy (variant) is made the same way each time, so
  // writing one again is safe.
  await put(pathname, data, { access, contentType, addRandomSuffix: false, allowOverwrite: true, abortSignal: timeout(50) });
}

/** A stored file's size, or null when there's no file at that path. */
export async function blobSize(pathname: string): Promise<number | null> {
  try {
    return (await head(pathname, { abortSignal: timeout(15) })).size;
  } catch (err) {
    if (err instanceof BlobNotFoundError) return null;
    throw err;
  }
}

/** A whole file, or only its first `firstBytes`. */
export async function blobRead(pathname: string, firstBytes?: number): Promise<Buffer> {
  const res = await get(pathname, {
    access,
    abortSignal: timeout(50),
    // The start of a file is read right after it's uploaded (to check it), so it's read from storage
    // itself rather than through the CDN cache.
    ...(firstBytes ? { useCache: false, headers: { Range: `bytes=0-${firstBytes - 1}` } } : {}),
  });
  if (!res || res.statusCode !== 200) throw new Error("Object not found");
  return readStream(res.stream, firstBytes);
}

async function readStream(stream: ReadableStream<Uint8Array>, limit = Infinity): Promise<Buffer> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (size < limit) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      size += value.byteLength;
    }
  } finally {
    // Stop the download once there's enough (a server that ignores the range sends the whole file).
    await reader.cancel().catch(() => undefined);
  }
  const all = Buffer.concat(chunks);
  return all.length > limit ? all.subarray(0, limit) : all;
}

/** Deletes a file. One that's already gone counts as deleted; any other failure is thrown. */
export async function blobDelete(pathname: string): Promise<void> {
  try {
    await del(pathname, { abortSignal: timeout(15) });
  } catch (err) {
    if (!(err instanceof BlobNotFoundError)) throw err;
  }
}

let downloadKey: Promise<IssuedSignedToken> | null = null;

/**
 * The key that signs download links. Getting one is a request to Vercel, so it covers the whole store
 * and is reused until shortly before it lapses. It never leaves the server: a link carries only its
 * own signature, for one file and one expiry time.
 */
async function downloadSigningKey(neededUntil: number): Promise<IssuedSignedToken> {
  const cached = downloadKey && (await downloadKey.catch(() => null));
  if (cached && cached.validUntil >= neededUntil + 60_000) return cached;
  const now = Date.now();
  const validUntil = Math.trunc(Math.min(now + MAX_KEY_MS - 60_000, Math.max(now + DAY_MS, neededUntil + 3600_000)));
  const pending = issueSignedToken({ operations: ["get"], validUntil, abortSignal: timeout(15) });
  downloadKey = pending;
  pending.catch(() => {
    if (downloadKey === pending) downloadKey = null;
  });
  return pending;
}

/** A link anyone can download this one file from until it expires. */
export async function blobDownloadUrl(pathname: string, ttlSeconds: number): Promise<string> {
  const validUntil = Math.trunc(Date.now() + Math.min(ttlSeconds * 1000, MAX_KEY_MS - 2 * 3600_000));
  const key = await downloadSigningKey(validUntil);
  return (await presignUrl(key, { operation: "get", pathname, access, validUntil })).presignedUrl;
}

/**
 * What the browser needs to upload one new file: a link that only accepts this path, this file type
 * and at most this size, and can't replace a file that's already there; and the headers @vercel/blob's
 * own browser upload sends with such a link. The key behind it is issued for this one upload, with
 * the same limits.
 */
export async function blobUploadLink(
  pathname: string,
  contentType: string,
  sizeBytes: number,
  ttlSeconds: number,
): Promise<{ url: string; headers: Record<string, string> }> {
  const validUntil = Math.trunc(Date.now() + ttlSeconds * 1000);
  const limits = { allowedContentTypes: [contentType], maximumSizeInBytes: sizeBytes };
  const key = await issueSignedToken({ pathname, operations: ["put"], ...limits, validUntil, abortSignal: timeout(15) });
  const { presignedUrl } = await presignUrl(key, { operation: "put", pathname, access, validUntil, ...limits, addRandomSuffix: false, allowOverwrite: false });
  return {
    url: presignedUrl,
    headers: {
      "x-api-version": BLOB_API_VERSION,
      "x-vercel-blob-access": access,
      "x-vercel-blob-store-id": parseStoreIdFromDelegationToken(key.delegationToken),
      "x-content-type": contentType,
    },
  };
}
