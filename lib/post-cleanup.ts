/**
 * Last-resort cleanup for fully automatic posting (pure): removes every sentence that still holds an AI
 * [placeholder] or a phrase a review flag quotes (“limited time”), so nothing unconfirmed is posted.
 */
const PLACEHOLDER = /\[[^\]\n]{2,80}\]/;

/** The phrases review flags quote, e.g. “Complimentary” in "Check this offer: “Complimentary” wasn't…". */
export function flaggedPhrases(flags: string[]): string[] {
  return flags.map((f) => f.match(/“([^”]{1,80})”/)?.[1]).filter((p): p is string => !!p);
}

/** Removes the sentences (and lines) of `text` that contain a placeholder or one of `phrases`. */
export function removeUnsupported(text: string, phrases: string[]): string {
  const lower = phrases.map((p) => p.toLowerCase());
  const bad = (s: string) => PLACEHOLDER.test(s) || lower.some((p) => s.toLowerCase().includes(p));
  return text
    .split("\n")
    .map((line) => {
      if (!bad(line)) return line;
      const sentences = line.match(/[^.!?]+[.!?]*\s*/g) ?? [line];
      return sentences.filter((s) => !bad(s)).join("").trim();
    })
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
