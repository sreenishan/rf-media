import type { Images } from "./render";

const cache = new Map<string, Promise<HTMLImageElement>>();

/** Loads a media library image for drawing on a canvas (CORS-enabled, so the canvas can be saved). */
export function loadMediaImage(id: string): Promise<HTMLImageElement> {
  let p = cache.get(id);
  if (!p) {
    p = new Promise<HTMLImageElement>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.decoding = "async";
      img.onload = () => resolve(img);
      img.onerror = () => reject(new Error("A photo couldn't be loaded. Check your connection and try again."));
      img.src = `/api/media/${id}`;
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
