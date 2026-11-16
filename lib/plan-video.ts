/**
 * Videos for content-plan posts (pure, safe for client and server). A plan's Reel and video posts get a
 * short video of animated words made from the post's own text, in the browser like the Video maker.
 */
import { emptySlide } from "@/lib/design/slides";
import type { Slide } from "@/lib/design/types";
import { isVideoFormat } from "@/lib/platforms";

/** Scenes per video and seconds per scene: 4 × 3 s gives a 12-second video. */
export const PLAN_VIDEO_SCENES = 4;
export const PLAN_VIDEO_SECONDS = 3;

/** Post statuses a video can still be added to: not yet approved, scheduled or published. */
export const VIDEO_STATUSES = ["draft", "review"];

type PostText = { title: string; hook: string; caption: string; cta: string };

/** Does this plan post still need its video? */
export function needsPlanVideo(post: { format: string; status: string; mediaAssetIds: string[] }): boolean {
  return isVideoFormat(post.format) && VIDEO_STATUSES.includes(post.status) && post.mediaAssetIds.length === 0;
}

/** Placeholders the AI left in the text ("[add the date]") never go into a video. */
const clean = (s: string) =>
  s
    .replace(/#\w+/g, "")
    .replace(/[“”"]/g, "")
    .replace(/[–—]/g, ", ")
    .replace(/\s+/g, " ")
    .trim();
const sentences = (text: string) =>
  text
    .split(/(?<=[.!?])\s+|\n+/)
    .map(clean)
    .filter((s) => s.length > 3 && !s.includes("["));
const words = (s: string, max: number) => s.split(/\s+/).filter(Boolean).slice(0, max).join(" ");

/** What the AI is asked to make the video's scenes about: the post itself. */
export function planVideoTopic(post: PostText): string {
  const parts = [post.hook || post.title, post.caption, post.cta && `Call to action: ${post.cta}`].map((p) => clean(p ?? "")).filter(Boolean);
  const topic = `A short video for this social media post. Keep to what the post says.\n${parts.join("\n")}`;
  return topic.length > 800 ? `${topic.slice(0, 797).trimEnd()}…` : topic;
}

const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;
/** Whole sentences only: a headline is at most 8 words and a smaller line at most 16, never cut off. */
const fits = (s: string | undefined, max: number) => (s && wordCount(s) <= max ? s : undefined);

/** Scenes made from the post's own sentences, when no AI service is available. */
export function fallbackScenes(post: PostText): Slide[] {
  const headline = fits(sentences(post.hook)[0], 8) ?? fits(clean(post.title), 8) ?? words(clean(post.title), 8);
  const body = sentences(post.caption).filter((l) => l !== headline);
  const titles = body.filter((l) => fits(l, 8));
  const subs = body.filter((l) => !titles.includes(l) && fits(l, 16));
  const cta = fits(sentences(post.cta)[0], 8) ?? "Follow for more";
  const scene = (kind: Slide["kind"], title: string, sub = ""): Slide => ({ ...emptySlide(kind), kind, title, sub, items: [] });
  const middle = titles.slice(0, 2).map((t, i) => scene("statement", t, subs[i] ?? ""));
  // A post with no short sentences still gets a middle scene, with its longer sentence underneath.
  if (!middle.length && subs[0]) middle.push(scene("statement", headline, subs[0]));
  return [scene("cover", headline, middle.length ? "" : (subs[0] ?? "")), ...middle, scene("cta", cta)].filter((s) => s.title);
}
