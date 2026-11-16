"use client";

import * as React from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Clapperboard, Square } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Select } from "@/components/ui/input";
import { Progress } from "@/components/ui/misc";
import { uploadMediaFile } from "@/lib/upload-client";
import { ensureFonts } from "@/lib/design/fonts";
import { frameFor } from "@/lib/design/render";
import { altTextFor, designProblems, fileBase } from "@/lib/design/slides";
import { STYLE_LIST } from "@/lib/design/styles";
import { videoDuration } from "@/lib/design/video";
import { VIDEO_UNSUPPORTED, canMakeVideo, encodeVideo } from "@/lib/design/encode";
import type { BrandMark, Design, StyleId } from "@/lib/design/types";
import { PLAN_VIDEO_SECONDS } from "@/lib/plan-video";
import { attachPlanVideo, writePlanVideo } from "../actions";

type Post = { id: string; title: string };
type Running = { done: number; total: number; title: string; step: string; fraction: number | null };

/**
 * Makes the videos for a plan's Reel and video posts, one after another, in this browser: the AI writes
 * each video's scenes from its post, the video is drawn and encoded here, saved to the media library and
 * put on its post. The tab has to stay open while it runs.
 */
export function PlanVideos({
  planId,
  posts,
  made,
  waiting,
  brand,
  canMake,
}: {
  planId: string;
  /** Posts whose draft is written and that still need a video. */
  posts: Post[];
  /** Video posts that already have one. */
  made: number;
  /** Video posts whose draft is still being written. */
  waiting: number;
  brand: BrandMark;
  /** False when this person can't save media or uploads aren't set up here. */
  canMake: boolean;
}) {
  const router = useRouter();
  const [style, setStyle] = React.useState<StyleId>("neon");
  const [supported, setSupported] = React.useState<boolean | null>(null);
  const [running, setRunning] = React.useState<Running | null>(null);
  const abort = React.useRef<AbortController | null>(null);

  React.useEffect(() => {
    void canMakeVideo().then(setSupported);
  }, []);

  // Leaving the page stops the videos still to be made, so ask first.
  React.useEffect(() => {
    if (!running) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [running]);

  const total = posts.length + made + waiting;

  async function start() {
    if (running || !posts.length) return;
    if (!supported) {
      toast.error(VIDEO_UNSUPPORTED);
      return;
    }
    const queue = [...posts];
    const ctrl = new AbortController();
    abort.current = ctrl;
    const failures: string[] = [];
    let added = 0;
    try {
      setRunning({ done: 0, total: queue.length, title: queue[0]!.title, step: "Loading fonts", fraction: null });
      await ensureFonts(style);
      for (const [i, post] of queue.entries()) {
        if (ctrl.signal.aborted) break;
        const show = (step: string, fraction: number | null) => setRunning({ done: i, total: queue.length, title: post.title, step, fraction });
        try {
          show("Writing the scenes", null);
          const words = await writePlanVideo({ planId, contentId: post.id });
          if (!words.ok || !words.data) throw new Error(words.ok ? "The scenes couldn't be written." : words.error);
          const design: Design = { style, mode: "video", size: "story", slides: words.data.slides, brand };
          const problem = designProblems(design)[0];
          if (problem) throw new Error(problem);
          const { width, height } = frameFor(design);
          const blob = await encodeVideo(design, PLAN_VIDEO_SECONDS, new Map(), (f) => show("Making the video", f), ctrl.signal);
          show("Saving the video", 0);
          const file = new File([blob], `${fileBase(design)}.mp4`, { type: "video/mp4" });
          const up = await uploadMediaFile(file, {
            folder: "Videos",
            meta: { width, height, duration: videoDuration(design.slides.length, PLAN_VIDEO_SECONDS) },
            onProgress: (p) => show("Saving the video", p),
          });
          if (!up.ok) throw new Error(up.error);
          const put = await attachPlanVideo({ planId, contentId: post.id, mediaAssetId: String(up.asset.id), altText: altTextFor(design) });
          if (!put.ok) throw new Error(put.error);
          added++;
        } catch (err) {
          if (err instanceof DOMException && err.name === "AbortError") break;
          failures.push(`${post.title || "Untitled"}: ${err instanceof Error ? err.message : "something went wrong"}`);
          // Storage or account-wide problems would repeat for every video.
          if (/storage|limit|verify your email|upgrade|plan/i.test(failures.at(-1)!)) break;
        }
      }
    } finally {
      abort.current = null;
      setRunning(null);
      router.refresh();
    }
    if (ctrl.signal.aborted) toast(`Stopped. ${added} video${added === 1 ? "" : "s"} added.`);
    else if (failures.length) toast.error(`${added} video${added === 1 ? "" : "s"} added. ${failures.length} couldn't be made. ${failures[0]}`, { duration: 12_000 });
    else toast.success(`${added} video${added === 1 ? "" : "s"} made and added to ${added === 1 ? "its post" : "their posts"}.`);
  }

  const status = running
    ? null
    : posts.length
      ? `${posts.length} post${posts.length === 1 ? "" : "s"} need${posts.length === 1 ? "s" : ""} a video${made ? ` · ${made} done` : ""}${waiting ? ` · ${waiting} more once their drafts are written` : ""}.`
      : waiting
        ? `${waiting} video post${waiting === 1 ? "" : "s"} will be ready for a video once ${waiting === 1 ? "its draft is" : "their drafts are"} written.`
        : `All ${made} video${made === 1 ? "" : "s"} made.`;

  return (
    <Card className="mb-6 p-5">
      <div className="flex flex-wrap items-start gap-4">
        <div className="min-w-0 flex-1 basis-72">
          <p className="flex items-center gap-2 text-sm font-medium text-fg">
            <Clapperboard className="size-4 text-primary" /> Videos ({total})
          </p>
          <p className="mt-0.5 text-[13px] text-muted">
            {running ? "Keep this tab open until the videos are done. Each one takes about 15 to 30 seconds." : status}{" "}
            {!running && posts.length > 0 && "The AI writes each video's scenes from its post, and the video is made right here in your browser."}
          </p>
          {!canMake && posts.length > 0 && <p className="mt-1 text-xs text-warning">You can't save videos here: ask an admin, or set up file storage.</p>}
          {canMake && supported === false && posts.length > 0 && <p className="mt-1 text-xs text-warning">{VIDEO_UNSUPPORTED}</p>}
        </div>
        {posts.length > 0 && canMake && (
          <div className="flex flex-wrap items-center gap-2">
            {!running && (
              <Select aria-label="Video style" value={style} onChange={(e) => setStyle(e.target.value as StyleId)} className="w-36">
                {STYLE_LIST.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </Select>
            )}
            {running ? (
              <Button variant="secondary" onClick={() => abort.current?.abort()}>
                <Square /> Stop
              </Button>
            ) : (
              <Button onClick={start} disabled={supported !== true}>
                <Clapperboard /> Make {posts.length} video{posts.length === 1 ? "" : "s"}
              </Button>
            )}
          </div>
        )}
      </div>
      {running && (
        <div className="mt-4">
          <p className="mb-1.5 truncate text-xs text-fg-2">
            Video {running.done + 1} of {running.total}: {running.title || "Untitled"} · {running.step}
          </p>
          <Progress
            value={((running.done + (running.fraction ?? 0)) / running.total) * 100}
            label="Videos made"
            valueText={`${running.done} of ${running.total}`}
          />
        </div>
      )}
    </Card>
  );
}
