/** Helpers for turning one piece of long content into per-platform drafts (pure). */
import { getPlatform, type Format } from "@/lib/platforms";

export const MIN_SOURCE_CHARS = 200;
export const MAX_SOURCE_CHARS = 12000;
export const MAX_TARGETS = 4;

/** The platform's main format: a text post where there is one, a short video script on video-first platforms. */
export function repurposeFormat(platform: string): Format {
  return getPlatform(platform).formats[0]!;
}

/** Internal title from the source's first line or sentence, cut at a word boundary. */
export function repurposeTitle(source: string, max = 60): string {
  const first = source.trim().split(/\n|(?<=[.!?])\s/)[0]!.replace(/^#+\s*/, "").trim();
  const base = first.length <= max ? first : `${first.slice(0, max).replace(/\s+\S*$/, "")}…`;
  return `Repurposed: ${base || "untitled"}`;
}

/** Topic line for the AI: the user's angle if given, otherwise a neutral instruction. */
export function repurposeTopic(angle: string, platform: string): string {
  const name = getPlatform(platform).name;
  return angle.trim() ? `${angle.trim()} (repurposed for ${name} from the source below)` : `Turn the most useful point in the source below into a ${name} post`;
}
