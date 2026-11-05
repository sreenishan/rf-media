/** Brand voice examples (pure, client-safe). */
export const MAX_VOICE_EXAMPLES = 10;
export const MIN_VOICE_EXAMPLES = 3;

/** Candidate captions from past posts: long enough to show a voice, de-duplicated, most recent first. */
export function voiceCandidates(posts: { caption: string; date: Date; platform: string }[], chosen: string[], limit = 30) {
  const seen = new Set(chosen.map((c) => c.trim()));
  const out: { text: string; date: Date; platform: string }[] = [];
  for (const p of [...posts].sort((a, b) => b.date.getTime() - a.date.getTime())) {
    const text = p.caption.trim();
    if (text.length < 20 || seen.has(text)) continue;
    seen.add(text);
    out.push({ text: text.slice(0, 1000), date: p.date, platform: p.platform });
    if (out.length >= limit) break;
  }
  return out;
}
