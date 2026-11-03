"use client";

import * as React from "react";
import { Heart, MessageCircle, Send, Bookmark, ThumbsUp, Repeat2, Share2, MoreHorizontal, Play, ImageIcon } from "lucide-react";
import { getPlatform } from "@/lib/platforms";
import { composeCaption } from "@/lib/ai/review";
import { MediaThumb } from "@/components/media";
import { cn } from "@/lib/utils";

type Props = {
  platform: string;
  format: string;
  accountName: string;
  username: string;
  hook: string;
  caption: string;
  cta: string;
  hashtags: string[];
  media: { id: string; mimeType: string; fileName: string }[];
};

function Media({ media, ratio, format }: { media: Props["media"]; ratio: string; format: string }) {
  const first = media[0];
  return (
    <div className={cn("relative w-full bg-subtle", ratio)}>
      {first ? (
        <MediaThumb asset={first} className="absolute inset-0" />
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 text-faint">
          <ImageIcon className="size-6" />
          <span className="text-[11px]">No media yet</span>
        </div>
      )}
      {["reel", "short", "video"].includes(format) && first && (
        <span className="absolute inset-0 flex items-center justify-center">
          <span className="rounded-full bg-black/50 p-3 text-white">
            <Play className="size-5 fill-current" />
          </span>
        </span>
      )}
      {media.length > 1 && <span className="absolute top-2 right-2 rounded-full bg-black/60 px-2 py-0.5 text-[10px] font-medium text-white">1/{media.length}</span>}
    </div>
  );
}

function Truncated({ text, lines = 3 }: { text: string; lines?: number }) {
  const [open, setOpen] = React.useState(false);
  const ref = React.useRef<HTMLSpanElement>(null);
  const [clamped, setClamped] = React.useState(false);
  // Measure real overflow: short posts with several paragraphs get clamped too. Hooks stay above the early return.
  React.useEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const check = () => setClamped(el.scrollHeight > el.clientHeight + 1);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [text, lines, open]);
  if (!text) return <span className="text-faint">Your caption will appear here.</span>;
  return (
    <span>
      <span ref={ref} className={cn("whitespace-pre-line", !open && (lines === 3 ? "line-clamp-3" : "line-clamp-5"))}>
        {text}
      </span>
      {(clamped || open) && (
        <button type="button" onClick={() => setOpen(!open)} className="rounded-sm font-medium text-zinc-500 hover:underline">
          {open ? "less" : "more"}
        </button>
      )}
    </span>
  );
}

/** Approximate platform preview. Real rendering varies by device and platform updates. */
export function PostPreview(props: Props) {
  const p = getPlatform(props.platform);
  const text = composeCaption(props);
  const avatar = (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold text-white" style={{ backgroundColor: p.color }}>
      {props.accountName[0]?.toUpperCase() ?? "?"}
    </span>
  );

  if (p.id === "instagram") {
    const ratio = props.format === "reel" || props.format === "story" ? "aspect-[9/16] max-h-[460px]" : "aspect-[4/5]";
    return (
      <div className="overflow-hidden rounded-xl border border-border bg-white text-[13px] text-zinc-900">
        <div className="flex items-center gap-2 px-3 py-2.5">
          {avatar}
          <span className="font-semibold">{props.username}</span>
          <MoreHorizontal className="ml-auto size-4" />
        </div>
        <Media media={props.media} ratio={ratio} format={props.format} />
        <div className="flex items-center gap-3.5 px-3 pt-2.5">
          <Heart className="size-5" />
          <MessageCircle className="size-5" />
          <Send className="size-5" />
          <Bookmark className="ml-auto size-5" />
        </div>
        <p className="px-3 pt-2 pb-3 leading-snug">
          <span className="mr-1.5 font-semibold">{props.username}</span>
          <Truncated text={text} />
        </p>
      </div>
    );
  }

  if (p.id === "youtube") {
    return (
      <div className="overflow-hidden rounded-xl border border-border bg-white text-[13px] text-zinc-900">
        <Media media={props.media} ratio={props.format === "short" ? "aspect-[9/16] max-h-[460px]" : "aspect-video"} format={props.format} />
        <div className="flex gap-2.5 p-3">
          {avatar}
          <div className="min-w-0">
            <p className="line-clamp-2 font-semibold">{props.hook || "Video title"}</p>
            <p className="mt-0.5 text-xs text-zinc-500">{props.accountName}</p>
            <p className="mt-2 text-xs text-zinc-600">
              <Truncated text={text} lines={3} />
            </p>
          </div>
        </div>
      </div>
    );
  }

  const isX = p.id === "x";
  return (
    <div className="overflow-hidden rounded-xl border border-border bg-white text-[13px] text-zinc-900">
      <div className="flex items-center gap-2 px-3 pt-3">
        {avatar}
        <div className="min-w-0 leading-tight">
          <p className="truncate font-semibold">{props.accountName}</p>
          <p className="truncate text-[11px] text-zinc-500">{isX ? props.username : p.id === "linkedin" ? "Just now · Public" : "Just now"}</p>
        </div>
        <MoreHorizontal className="ml-auto size-4 text-zinc-500" />
      </div>
      <p className="px-3 py-2.5 leading-snug">
        <Truncated text={text} lines={p.id === "linkedin" ? 3 : 5} />
      </p>
      {(props.media.length > 0 || ["video", "reel", "pin"].includes(props.format)) && (
        <Media media={props.media} ratio={p.id === "pinterest" ? "aspect-[2/3]" : props.format === "reel" ? "aspect-[9/16] max-h-[460px]" : "aspect-[1.91/1]"} format={props.format} />
      )}
      <div className="flex items-center justify-around border-t border-zinc-100 px-2 py-2 text-xs text-zinc-600">
        {isX ? (
          <>
            <MessageCircle className="size-4" />
            <Repeat2 className="size-4" />
            <Heart className="size-4" />
            <Share2 className="size-4" />
          </>
        ) : (
          <>
            <span className="flex items-center gap-1.5">
              <ThumbsUp className="size-4" /> Like
            </span>
            <span className="flex items-center gap-1.5">
              <MessageCircle className="size-4" /> Comment
            </span>
            <span className="flex items-center gap-1.5">
              <Share2 className="size-4" /> Share
            </span>
          </>
        )}
      </div>
    </div>
  );
}
