import type { Images } from "./render";

const cache = new Map<string, Promise<HTMLImageElement>>();

/**
 * Where the makers load a library photo from. With Vercel Blob or S3/R2 storage, /api/media/<id>
 * redirects to a signed storage link, so the photo comes from the bucket (which must allow GET from
 * the site: docs/deployment.md). The route ignores `canvas=1`; it only gives this load its own
 * address. Thumbnails show the same file in plain <img> tags, without CORS, and the browser caches
 * their redirect for an hour: reusing that redirect, or the storage reply it led to, would fail here.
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
