import type { Images } from "./render";

const cache = new Map<string, Promise<HTMLImageElement>>();

/**
 * Where the makers load a library photo from. With `canvas=1`, /api/media/<id> sends photos up to
 * 4 MB from the app itself, so drawing them needs no CORS from the storage. Larger ones redirect to
 * a signed storage link, which must allow GET from the site (Vercel Blob, or an S3/R2 bucket with the
 * policy in docs/deployment.md). The separate address also keeps this load from reusing the
 * thumbnails' cached redirect (plain <img> tags, loaded without CORS), which would fail here.
 */
export const canvasImageUrl = (id: string) => `/api/media/${id}?canvas=1`;

/** Loads a media library image for drawing on a canvas (CORS-enabled, so the canvas can be saved). */
export function loadMediaImage(id: string): Promise<HTMLImageElement> {
  let p = cache.get(id);
  if (!p) {
    p = new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.decoding = "async";
      img.onload = () => resolve(img);
      img.onerror = () =>
        reject(new Error("A photo couldn't be loaded. Check your connection and try again. If it keeps happening with an S3 or R2 bucket, an administrator needs to allow viewing from this site in the bucket's CORS settings."));
      img.src = canvasImageUrl(id);
    });
    p.catch(() => cache.delete(id));
    cache.set(id, p);
  }
  return p;
}

export async function loadImages(ids: string[]): Promise<Images> {
  const unique = [...new Set(ids.filter(Boolean))];
  const loaded = await Promise.all(unique.map(async (id) => [id, await loadMediaImage(id)] as const));
  return new Map(loaded);
}
