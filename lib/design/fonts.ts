import { STYLES, type FontFile } from "./styles";
import type { StyleId } from "./types";

/** Font files live in /public/fonts (open-licence fonts; see public/fonts/LICENSE.txt). */
export const fontUrl = (f: FontFile) => `/fonts/${f.file}.woff2`;

const loaded = new Map<string, Promise<void>>();

function loadOne(f: FontFile): Promise<void> {
  const key = f.file;
  let p = loaded.get(key);
  if (!p) {
    p = (async () => {
      const face = new FontFace(f.family, `url(${fontUrl(f)})`, { weight: String(f.weight), style: f.style ?? "normal", display: "block" });
      await face.load();
      document.fonts.add(face);
    })();
    // A failed font can be retried later (e.g. after a network blip).
    p.catch(() => loaded.delete(key));
    loaded.set(key, p);
  }
  return p;
}

/** Loads every font a style draws with. Canvas text silently falls back to another font otherwise. */
export async function ensureFonts(style: StyleId): Promise<void> {
  await Promise.all(STYLES[style].fonts.map(loadOne));
}

export async function ensureAllFonts(): Promise<void> {
  const seen = new Set<string>();
  const all: FontFile[] = [];
  for (const s of Object.values(STYLES))
    for (const f of s.fonts)
      if (!seen.has(f.file)) {
        seen.add(f.file);
        all.push(f);
      }
  await Promise.all(all.map(loadOne));
}
