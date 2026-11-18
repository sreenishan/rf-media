"use client";

import * as React from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowLeft, ChevronLeft, ChevronRight, Download, GalleryHorizontal, ImageIcon, Pause, Play, Plus, Smartphone, Undo2, WandSparkles, type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardBody, CardHeader } from "@/components/ui/card";
import { Input, Label, Select } from "@/components/ui/input";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { Segmented } from "@/components/ui/tabs";
import { Notice, PageHeader, Progress } from "@/components/ui/misc";
import { useAction } from "@/components/use-action";
import type { MediaItem } from "@/components/media";
import { uploadMediaFile } from "@/lib/upload-client";
import { ensureAllFonts } from "@/lib/design/fonts";
import { loadImages } from "@/lib/design/images";
import { frameFor, slideFiles, type Images } from "@/lib/design/render";
import { KIND_LABELS, altTextFor, designFileCount, designProblems, designTitle, emptySlide, fileBase, noRoomOnPost, starterSlides, withSamples } from "@/lib/design/slides";
import { FPS, VideoComposer, sceneSecondsChoices, videoDuration, videoProblems } from "@/lib/design/video";
import { VIDEO_UNSUPPORTED, canMakeVideo, downloadFile, encodeVideo } from "@/lib/design/encode";
import { MAX_SLIDES, type BrandMark, type Design, type DesignMode, type DesignSize, type Slide, type SlideKind, type StyleId } from "@/lib/design/types";
import { cn } from "@/lib/utils";
import { startPostWithMedia, writeSlides } from "./actions";
import type { MakerOptions } from "./load";
import { BrandFields, PhotoPicker, SlideCanvas, SlideEditor, StylePicker } from "./parts";

export type Shape = "post" | "carousel" | "story";

const SHAPES: { value: Shape; label: string; hint: string; icon: LucideIcon }[] = [
  { value: "post", label: "One image", hint: "A single picture for your feed", icon: ImageIcon },
  { value: "carousel", label: "Carousel", hint: "2 to 10 slides people swipe through", icon: GalleryHorizontal },
  { value: "story", label: "Story", hint: "A tall picture for Stories", icon: Smartphone },
];

const ADD_KINDS: SlideKind[] = ["list", "statement", "photo", "cover", "cta"];

/** Brand details for designs, remembered in this browser per workspace. */
function useStoredBrand(workspaceId: string, initial: BrandMark) {
  const key = `rf_design_brand_${workspaceId}`;
  const [brand, setState] = React.useState(initial);
  React.useEffect(() => {
    try {
      const raw = window.localStorage.getItem(key);
      if (!raw) return;
      const b = JSON.parse(raw) as Record<string, unknown>;
      const str = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : null);
      setState((s) => ({
        name: str(b.name, 40) ?? s.name,
        initials: str(b.initials, 3) ?? s.initials,
        handle: str(b.handle, 40) ?? s.handle,
        site: str(b.site, 60) ?? s.site,
        color: typeof b.color === "string" && (b.color === "" || /^#[0-9a-f]{6}$/i.test(b.color)) ? b.color : s.color,
      }));
    } catch {
      // Storage can be blocked; the workspace's details still work.
    }
  }, [key]);
  const set = React.useCallback(
    (b: BrandMark) => {
      setState(b);
      try {
        window.localStorage.setItem(key, JSON.stringify(b));
      } catch {
        // Not remembered this time; nothing else depends on it.
      }
    },
    [key],
  );
  const reset = React.useCallback(() => {
    setState(initial);
    try {
      window.localStorage.removeItem(key);
    } catch {
      // Ignore.
    }
  }, [key, initial]);
  return [brand, set, reset] as const;
}

function StepTitle({ n, children }: { n: number; children: React.ReactNode }) {
  return (
    <span className="flex items-center gap-2">
      <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-soft text-xs font-semibold text-primary" aria-hidden>
        {n}
      </span>
      {children}
    </span>
  );
}

const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;

/** Plays the video in the page, drawn live from the design (no file needed). */
function VideoPreview({ design, seconds, images, ready, seek }: { design: Design; seconds: number; images: Images; ready: boolean; seek: { t: number; n: number } }) {
  const ref = React.useRef<HTMLCanvasElement>(null);
  const timeRef = React.useRef(0);
  const [time, setTime] = React.useState(0);
  const [playing, setPlaying] = React.useState(false);
  const duration = videoDuration(design.slides.length, seconds);
  const composer = React.useMemo(() => (ready ? new VideoComposer(design, seconds, images) : null), [design, seconds, images, ready]);
  React.useEffect(() => () => composer?.dispose(), [composer]);

  const drawAt = React.useCallback(
    (t: number) => {
      const c = ref.current;
      const ctx = c?.getContext("2d");
      if (!c || !ctx || !composer) return;
      const f = frameFor(design);
      const scale = c.width / f.width;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      ctx.fillStyle = "#000";
      ctx.fillRect(0, 0, f.width, f.height);
      composer.draw(ctx, t);
    },
    [composer, design],
  );

  // Jump to a scene when one is picked in the editor.
  const seekN = seek.n;
  React.useEffect(() => {
    if (!seekN) return;
    setPlaying(false);
    timeRef.current = seek.t;
    setTime(seek.t);
  }, [seekN]); // eslint-disable-line react-hooks/exhaustive-deps

  React.useEffect(() => {
    if (timeRef.current > duration) {
      timeRef.current = duration;
      setTime(duration);
    }
    if (!playing) {
      drawAt(timeRef.current);
      return;
    }
    let raf = 0;
    let last = performance.now();
    let shown = 0;
    const tick = (now: number) => {
      timeRef.current = Math.min(duration, timeRef.current + (now - last) / 1000);
      last = now;
      drawAt(timeRef.current);
      if (now - shown > 100) {
        shown = now;
        setTime(timeRef.current);
      }
      if (timeRef.current >= duration) {
        setTime(duration);
        setPlaying(false);
        return;
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [playing, drawAt, duration]);

  React.useEffect(() => {
    if (!playing) drawAt(time);
  }, [time, playing, drawAt]);

  const toggle = () => {
    if (!playing && timeRef.current >= duration - 0.05) {
      timeRef.current = 0;
      setTime(0);
    }
    setPlaying((p) => !p);
  };

  return (
    <div className="mx-auto w-full max-w-[240px] sm:max-w-[280px]">
      <div className="relative overflow-hidden rounded-lg bg-black shadow-[var(--shadow-card)]" style={{ aspectRatio: "9 / 16" }}>
        {ready ? (
          <canvas ref={ref} width={540} height={960} className="block size-full" role="img" aria-label="Video preview" />
        ) : (
          <div className="absolute inset-0 animate-pulse bg-zinc-800" aria-hidden />
        )}
        {ready && !playing && (
          <button type="button" onClick={toggle} className="absolute inset-0 flex items-center justify-center bg-black/0 transition-colors hover:bg-black/15" aria-label="Play the preview">
            <span className="flex size-14 items-center justify-center rounded-full bg-black/55 text-white shadow-lg backdrop-blur-sm">
              <Play className="ml-0.5 size-6" aria-hidden />
            </span>
          </button>
        )}
      </div>
      <div className="mt-3 flex items-center gap-2">
        <Button variant="secondary" size="icon-sm" onClick={toggle} disabled={!ready} aria-label={playing ? "Pause" : "Play"}>
          {playing ? <Pause /> : <Play />}
        </Button>
        <input
          type="range"
          min={0}
          max={duration}
          step={1 / FPS}
          value={Math.min(time, duration)}
          onChange={(e) => {
            setPlaying(false);
            timeRef.current = Number(e.target.value);
            setTime(timeRef.current);
          }}
          className="h-2 min-w-0 flex-1 cursor-pointer accent-[var(--color-primary)]"
          aria-label="Position in the video"
          aria-valuetext={`${clock(time)} of ${clock(duration)}`}
        />
        <span className="w-[74px] shrink-0 text-right text-xs text-muted tabular">
          {clock(time)} / {clock(duration)}
        </span>
      </div>
    </div>
  );
}

export function Maker({ kind, options, initialShape = "post" }: { kind: "photo" | "video"; options: MakerOptions; initialShape?: Shape }) {
  const router = useRouter();
  const isVideo = kind === "video";
  const [shape, setShape] = React.useState<Shape>(initialShape);
  const [style, setStyle] = React.useState<StyleId>(isVideo ? "neon" : "notebook");
  const [slides, setSlides] = React.useState<Slide[]>(() => starterSlides(isVideo ? "video" : "carousel"));
  const [active, setActive] = React.useState(0);
  const [seconds, setSeconds] = React.useState(3);
  const [brand, setBrand, resetBrand] = useStoredBrand(options.workspaceId, options.brand);
  const [brandOpen, setBrandOpen] = React.useState(false);
  const [extraImages, setExtraImages] = React.useState<MediaItem[]>([]);
  const [pickerFor, setPickerFor] = React.useState<number | null>(null);
  const [topic, setTopic] = React.useState("");
  const [count, setCount] = React.useState(isVideo ? 4 : 5);
  const [undo, setUndo] = React.useState<Slide[] | null>(null);
  const [showProblems, setShowProblems] = React.useState(false);
  const [busy, setBusy] = React.useState<{ label: string; fraction: number | null } | null>(null);
  const [replace, setReplace] = React.useState<"replace" | "add">("replace");
  const [seek, setSeek] = React.useState({ t: 0, n: 0 });
  const [videoOk, setVideoOk] = React.useState<boolean | null>(isVideo ? null : true);
  const dirty = React.useRef(false);
  const abort = React.useRef<AbortController | null>(null);
  const videoCache = React.useRef<{ key: string; blob: Blob } | null>(null);

  const mode: DesignMode = isVideo ? "video" : shape === "carousel" ? "carousel" : "single";
  const size: DesignSize = isVideo || shape === "story" ? "story" : "portrait";
  const design = React.useMemo<Design>(() => ({ style, mode, size, slides: mode === "single" ? slides.slice(0, 1) : slides, brand }), [style, mode, size, slides, brand]);
  const preview = React.useMemo(() => withSamples(design), [design]);
  const shownSlides = design.slides;
  const current = Math.max(0, Math.min(active, shownSlides.length - 1));
  const samplesShown = preview.slides.some((s, i) => s !== design.slides[i]);
  const word = isVideo ? "Scene" : "Slide";

  // Fonts: every style's, since the style picker draws all of them.
  const [fontsReady, setFontsReady] = React.useState(false);
  React.useEffect(() => {
    let live = true;
    ensureAllFonts()
      .catch(() => toast.error("Some fonts didn't load. Check your connection: the preview may look a little different."))
      .finally(() => live && setFontsReady(true));
    return () => {
      live = false;
    };
  }, []);

  React.useEffect(() => {
    if (!isVideo) return;
    let live = true;
    canMakeVideo()
      .then((ok) => live && setVideoOk(ok))
      .catch(() => live && setVideoOk(false));
    return () => {
      live = false;
    };
  }, [isVideo]);

  // Photos used on photo slides.
  const photoIds = React.useMemo(() => [...new Set(design.slides.filter((s) => s.kind === "photo" && s.mediaId).map((s) => s.mediaId))], [design.slides]);
  const [images, setImages] = React.useState<Images>(() => new Map());
  const photoKey = photoIds.join(",");
  React.useEffect(() => {
    if (!photoKey) return;
    let live = true;
    loadImages(photoKey.split(","))
      .then((m) => live && setImages(m))
      .catch((e: unknown) => live && toast.error(e instanceof Error ? e.message : "A photo couldn't be loaded."));
    return () => {
      live = false;
    };
  }, [photoKey]);
  const photosReady = photoIds.every((id) => images.has(id));
  const ready = fontsReady && photosReady;

  const library = React.useMemo(() => [...extraImages, ...options.images.filter((m) => !extraImages.some((e) => e.id === m.id))], [extraImages, options.images]);
  const nameOf = (id: string) => library.find((m) => m.id === id)?.fileName ?? null;
  const canStore = options.uploadsEnabled && options.can.save;
  const allowPhoto = library.length > 0 || canStore;

  // Warn before leaving with work that isn't saved.
  React.useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (dirty.current || busy) e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [busy]);

  const touch = () => {
    dirty.current = true;
  };
  const pick = (i: number) => {
    setActive(i);
    if (isVideo) setSeek((s) => ({ t: i * seconds + Math.min(1.2, seconds * 0.5), n: s.n + 1 }));
  };
  const updateSlide = (i: number, s: Slide) => {
    touch();
    setSlides((all) => all.map((x, j) => (j === i ? s : x)));
  };
  const moveSlide = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= slides.length) return;
    touch();
    setSlides((all) => {
      const next = [...all];
      [next[i], next[j]] = [next[j]!, next[i]!];
      return next;
    });
    setActive(j);
  };
  const removeSlide = (i: number) => {
    if (slides.length <= 1) return;
    touch();
    setSlides((all) => all.filter((_, j) => j !== i));
    setActive(Math.max(0, i - 1));
  };
  const addSlide = (k: SlideKind) => {
    if (slides.length >= MAX_SLIDES) return;
    touch();
    // A new slide goes before the ending, so the ending stays last.
    const at = slides[slides.length - 1]?.kind === "cta" && current === slides.length - 1 ? current : current + 1;
    setSlides((all) => [...all.slice(0, at), emptySlide(k), ...all.slice(at)]);
    pick(at);
    if (k === "photo") setPickerFor(at);
  };
  const changeShape = (s: Shape) => {
    setShape(s);
    setActive(0);
    if (s === "carousel" && slides.length < 2) setSlides((all) => [...all, emptySlide("list"), emptySlide("cta")]);
  };

  // --- AI words
  const writer = useAction(writeSlides);
  const write = async () => {
    if (topic.trim().length < 3) {
      toast.error("Describe what it's about first, in a few words.");
      document.getElementById("design-topic")?.focus();
      return;
    }
    const r = await writer.run({ topic: topic.trim(), mode, count: mode === "single" ? 1 : count });
    const got = r?.ok ? r.data?.slides : undefined;
    if (!got?.length) return;
    // Keep chosen photos: AI slides fill the words, photo slides keep their place where they fit.
    setUndo(slides);
    touch();
    setSlides(mode === "single" ? [got[0]!, ...slides.slice(1)] : got);
    pick(0);
    toast.success("Done. Read it through and change anything you like.");
  };

  // --- Saving
  // A video under 3 seconds can't be posted to Instagram or scheduled, so it isn't made at all.
  const lengthProblems = isVideo ? videoProblems(design.slides.length, seconds) : [];
  const problems = [...designProblems(design), ...lengthProblems];
  const base = fileBase(design);
  const frame = frameFor(design);
  const duration = videoDuration(design.slides.length, seconds);
  const format: Shape | "reel" = isVideo ? "reel" : shape;
  // "Add after them" on a post that can't take this many more files: said before anything is uploaded.
  const noRoom = options.post && options.post.mediaCount > 0 && replace === "add" ? noRoomOnPost(options.post.mediaCount, designFileCount(design), kind) : null;

  async function getVideo(signal: AbortSignal): Promise<Blob> {
    const key = JSON.stringify([design, seconds]);
    if (videoCache.current?.key === key) return videoCache.current.blob;
    setBusy({ label: "Making your video", fraction: 0 });
    const blob = await encodeVideo(design, seconds, images, (f) => setBusy({ label: "Making your video", fraction: f }), signal);
    videoCache.current = { key, blob };
    return blob;
  }

  async function makeFiles(signal: AbortSignal): Promise<File[]> {
    if (isVideo) return [new File([await getVideo(signal)], `${base}.mp4`, { type: "video/mp4" })];
    setBusy({ label: shownSlides.length > 1 ? "Drawing your slides" : "Drawing your image", fraction: null });
    return slideFiles(design, base, images);
  }

  /** Runs a save or download; the task returns true when it navigates away (keep the busy state). */
  async function run(task: (signal: AbortSignal) => Promise<boolean>) {
    if (busy) return;
    if (problems.length) {
      setShowProblems(true);
      toast.error(problems[0]!);
      return;
    }
    if (!ready) {
      toast.error("Still loading fonts or photos. Try again in a moment.");
      return;
    }
    if (isVideo && videoOk === false) {
      toast.error(VIDEO_UNSUPPORTED);
      return;
    }
    const ctrl = new AbortController();
    abort.current = ctrl;
    let leaving = false;
    try {
      leaving = await task(ctrl.signal);
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") toast("Stopped. Nothing was saved.");
      else toast.error(e instanceof Error ? e.message : "Something went wrong. Please try again.");
    } finally {
      abort.current = null;
      if (!leaving) setBusy(null);
    }
  }

  const download = () =>
    run(async (signal) => {
      const files = await makeFiles(signal);
      for (const [i, f] of files.entries()) {
        downloadFile(f, f.name);
        if (i < files.length - 1) await new Promise((r) => setTimeout(r, 400));
      }
      toast.success(files.length > 1 ? `Downloaded ${files.length} images.` : isVideo ? "Video downloaded." : "Image downloaded.");
      return false;
    });

  const save = () =>
    run(async (signal) => {
      if (noRoom) throw new Error(noRoom);
      const files = await makeFiles(signal);
      const ids: string[] = [];
      for (const [i, f] of files.entries()) {
        if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
        const label = files.length > 1 ? `Saving image ${i + 1} of ${files.length}` : isVideo ? "Saving your video" : "Saving your image";
        setBusy({ label, fraction: isVideo ? 0 : i / files.length });
        const res = await uploadMediaFile(f, {
          folder: isVideo ? "Videos" : "Designs",
          meta: isVideo ? { width: frame.width, height: frame.height, duration } : { width: frame.width, height: frame.height },
          onProgress: isVideo ? (p) => setBusy({ label, fraction: p }) : undefined,
        });
        if (!res.ok) throw new Error(res.error);
        ids.push(String(res.asset.id));
      }
      dirty.current = false;
      if (options.post) {
        const q = new URLSearchParams({ addMedia: ids.join(","), made: kind, format, alt: altTextFor(design) });
        if (options.post.mediaCount > 0 && replace === "replace") q.set("replace", "1");
        setBusy({ label: "Opening your post", fraction: null });
        router.push(`/app/studio/${options.post.id}?${q}`);
        return true;
      }
      if (!options.can.post) {
        toast.success(`Saved to your media library, in the ${isVideo ? "Videos" : "Designs"} folder.`);
        return false;
      }
      setBusy({ label: "Starting your post", fraction: null });
      const r = await startPostWithMedia({ mediaAssetIds: ids, format, title: designTitle(design), altText: altTextFor(design), madeWith: kind });
      if (!r.ok || !r.data) throw new Error(r.ok ? "The post couldn't be started. Please try again." : r.error);
      toast.success(isVideo ? "Video saved. Now add a caption." : "Design saved. Now add a caption.");
      router.push(`/app/studio/${r.data.id}`);
      return true;
    });

  const saveLabel = options.post ? "Add to my post" : options.can.post ? "Save and add a caption" : "Save to media library";
  const downloadLabel = isVideo ? "Download MP4" : shownSlides.length > 1 ? `Download ${shownSlides.length} images` : "Download image";
  const slide = shownSlides[current]!;

  return (
    <div>
      <PageHeader
        eyebrow={
          <Link href={options.post ? `/app/studio/${options.post.id}` : "/app/create"} className="inline-flex items-center gap-1 rounded-sm text-[13px] text-muted hover:text-fg">
            <ArrowLeft className="size-3.5" aria-hidden /> {options.post ? "Back to the post" : "Create"}
          </Link>
        }
        title={isVideo ? "Make a video" : "Design a photo"}
        description={
          options.post
            ? `For the post "${options.post.title}". Pick a style, add your words, then add it to the post.`
            : isVideo
              ? "A short video with moving words, ready for Reels. Pick a style, add your words, and save. Made free, right here in your browser."
              : "Pick a style, add your words, and save. Made free, right here in your browser."
        }
      />

      {!canStore && (
        <Notice tone="info" title={options.uploadsEnabled ? "You can download, but not save." : "Saving isn't set up yet."}>
          {options.uploadsEnabled
            ? "Your role can't add files to the media library. Download your design and send it to someone who can."
            : "File storage isn't connected in this workspace, so designs can't be saved to the media library yet. You can still download them."}
        </Notice>
      )}
      {isVideo && videoOk === false && (
        <Notice tone="warning" title="Videos can't be made in this browser.">
          {VIDEO_UNSUPPORTED} You can still set up the video and see the preview here.
        </Notice>
      )}

      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(300px,380px)]">
        <div className="min-w-0 space-y-6">
          {!isVideo && (
            <Card>
              <CardHeader title={<StepTitle n={1}>What are you making?</StepTitle>} />
              <CardBody>
                <div role="radiogroup" aria-label="What are you making?" className="grid gap-2 sm:grid-cols-3">
                  {SHAPES.map((s) => {
                    const on = shape === s.value;
                    return (
                      <button
                        key={s.value}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => changeShape(s.value)}
                        className={cn(
                          "flex items-start gap-3 rounded-2xl border p-3 text-left transition-colors focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none",
                          on ? "border-primary bg-primary-soft" : "border-border bg-surface hover:bg-subtle",
                        )}
                      >
                        <span className={cn("flex size-9 shrink-0 items-center justify-center rounded-lg", on ? "bg-primary text-primary-fg" : "bg-subtle text-muted")}>
                          <s.icon className="size-[18px]" aria-hidden />
                        </span>
                        <span className="min-w-0">
                          <span className="block text-sm font-semibold text-fg">{s.label}</span>
                          <span className="block text-xs leading-snug text-muted">{s.hint}</span>
                        </span>
                      </button>
                    );
                  })}
                </div>
              </CardBody>
            </Card>
          )}

          <Card>
            <CardHeader title={<StepTitle n={isVideo ? 1 : 2}>Pick a style</StepTitle>} description="Each style has its own colours, fonts and layout. Your words appear in all of them." />
            <CardBody>
              <StylePicker
                value={style}
                onChange={(s) => {
                  touch();
                  setStyle(s);
                }}
                design={preview}
                images={images}
                ready={ready}
              />
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title={<StepTitle n={isVideo ? 2 : 3}>Add your words</StepTitle>}
              description={mode === "single" ? "Type your own, or let AI write them for you." : `Type your own, or let AI write every ${word.toLowerCase()} for you.`}
            />
            <CardBody className="space-y-5">
              {options.aiWriter && (
                <div className="rounded-2xl border border-primary/20 bg-primary-soft/50 p-3.5">
                  <Label htmlFor="design-topic" className="flex items-center gap-1.5">
                    <WandSparkles className="size-4 text-primary" aria-hidden /> Let AI write it
                  </Label>
                  <div className="mt-2 flex flex-col gap-2 sm:flex-row">
                    <Input
                      id="design-topic"
                      value={topic}
                      maxLength={800}
                      onChange={(e) => setTopic(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          void write();
                        }
                      }}
                      placeholder={isVideo ? "What is it about? e.g. How we pack every order with care" : "What is it about? e.g. 3 reasons to try our new cold coffee"}
                      className="min-w-0 flex-1"
                    />
                    {mode !== "single" && (
                      <Select aria-label={`How many ${word.toLowerCase()}s`} value={count} onChange={(e) => setCount(Number(e.target.value))} className="sm:w-32">
                        {[3, 4, 5, 6, 7, 8].map((n) => (
                          <option key={n} value={n}>
                            {n} {word.toLowerCase()}s
                          </option>
                        ))}
                      </Select>
                    )}
                    <Button onClick={() => void write()} loading={writer.pending}>
                      <WandSparkles /> Write it
                    </Button>
                  </div>
                  <p className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                    <span>Uses your brand profile and only the facts you give. You can change every word after.</span>
                    {undo && (
                      <button
                        type="button"
                        className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                        onClick={() => {
                          setSlides(undo);
                          setUndo(null);
                          setActive(0);
                        }}
                      >
                        <Undo2 className="size-3.5" aria-hidden /> Undo
                      </button>
                    )}
                  </p>
                </div>
              )}

              {mode !== "single" && (
                <div>
                  <div className="mb-2 flex items-center justify-between gap-3">
                    <p className="text-[13px] font-medium text-fg">
                      {word}s <span className="font-normal text-muted">· tap one to edit it</span>
                    </p>
                    {slides.length < MAX_SLIDES && (
                      <Menu>
                        <MenuTrigger asChild>
                          <Button variant="secondary" size="sm">
                            <Plus /> Add {word.toLowerCase()}
                          </Button>
                        </MenuTrigger>
                        <MenuContent>
                          {ADD_KINDS.filter((k) => allowPhoto || k !== "photo").map((k) => (
                            <MenuItem key={k} onSelect={() => addSlide(k)}>
                              <span className="flex flex-col">
                                <span>{KIND_LABELS[k].label}</span>
                                <span className="text-xs text-muted">{KIND_LABELS[k].hint}</span>
                              </span>
                            </MenuItem>
                          ))}
                        </MenuContent>
                      </Menu>
                    )}
                  </div>
                  <ol className="-mx-1 flex gap-2 overflow-x-auto px-1 pt-1 pb-2 scrollbar-thin">
                    {shownSlides.map((s, i) => (
                      <li key={i} className="shrink-0">
                        <button
                          type="button"
                          onClick={() => pick(i)}
                          aria-current={i === current ? "step" : undefined}
                          aria-label={`${word} ${i + 1}: ${KIND_LABELS[s.kind].label}`}
                          className={cn(
                            "block w-[76px] rounded-lg p-1 text-left transition-colors focus-visible:ring-3 focus-visible:ring-primary/30 focus-visible:outline-none",
                            i === current ? "bg-primary-soft ring-2 ring-primary" : "ring-1 ring-border hover:bg-subtle",
                          )}
                        >
                          <SlideCanvas design={preview} index={i} images={images} ready={ready} width={68} className="rounded" />
                          <span className="mt-1 block truncate text-center text-[11px] font-medium text-fg-2">
                            {i + 1}. {KIND_LABELS[s.kind].label}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ol>
                </div>
              )}

              <div className={cn(mode !== "single" && "rounded-2xl border border-border p-4")}>
                {mode !== "single" && (
                  <p className="mb-3 text-sm font-semibold text-fg">
                    {word} {current + 1} of {shownSlides.length}
                  </p>
                )}
                <SlideEditor
                  key={current}
                  slide={slide}
                  index={current}
                  count={mode === "single" ? 1 : shownSlides.length}
                  style={style}
                  onChange={(s) => updateSlide(current, s)}
                  onMove={(dir) => moveSlide(current, dir)}
                  onRemove={() => removeSlide(current)}
                  onPickPhoto={() => setPickerFor(current)}
                  photoName={slide.mediaId ? nameOf(slide.mediaId) : null}
                  allowPhoto={allowPhoto}
                  noun={isVideo ? "scene" : "slide"}
                />
              </div>
            </CardBody>
          </Card>

          <Card>
            <CardHeader
              title={<StepTitle n={isVideo ? 3 : 4}>Your name on it</StepTitle>}
              description={[brand.name || "No name yet", brand.handle ? `@${brand.handle}` : "", brand.site].filter(Boolean).join(" · ")}
              action={
                <Button variant="secondary" size="sm" onClick={() => setBrandOpen((o) => !o)} aria-expanded={brandOpen} aria-controls="brand-fields">
                  {brandOpen ? "Done" : "Change"}
                </Button>
              }
            />
            {brandOpen && (
              <CardBody id="brand-fields" className="space-y-3">
                <BrandFields
                  brand={brand}
                  accounts={options.accounts}
                  onChange={(b) => {
                    touch();
                    setBrand(b);
                  }}
                />
                <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
                  <span>Remembered in this browser for your next designs.</span>
                  <button type="button" className="font-medium text-primary hover:underline" onClick={resetBrand}>
                    Use my brand profile again
                  </button>
                </p>
              </CardBody>
            )}
          </Card>
        </div>

        {/* Phones: preview above the steps and Finish below them. Larger screens: both beside the steps. */}
        <div className="contents lg:sticky lg:top-20 lg:block lg:space-y-6 lg:self-start">
          <Card className="order-first lg:order-none">
            <CardHeader
              title="Preview"
              description={samplesShown ? "Example words show where you haven't typed yet. They aren't saved." : isVideo ? "Press play to watch it." : undefined}
            />
            <CardBody>
              {isVideo ? (
                <>
                  <VideoPreview design={preview} seconds={seconds} images={images} ready={ready} seek={seek} />
                  <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
                    <span id="scene-length" className="text-[13px] font-medium text-fg">
                      Each scene
                    </span>
                    <Segmented
                      aria-labelledby="scene-length"
                      size="sm"
                      value={String(seconds)}
                      onChange={(v) => {
                        touch();
                        setSeconds(Number(v));
                      }}
                      options={sceneSecondsChoices(shownSlides.length, seconds).map((s) => ({ value: String(s), label: `${s}s` }))}
                    />
                  </div>
                  <p className="mt-2 text-xs text-muted">
                    {shownSlides.length === 1 ? "1 scene" : `${shownSlides.length} scenes`} · {duration} seconds · 1080 × 1920
                  </p>
                  {lengthProblems[0] && <p className="mt-1 text-xs text-warning">{lengthProblems[0]}</p>}
                </>
              ) : (
                <>
                  <div className="relative mx-auto w-full max-w-[260px] sm:max-w-[340px]">
                    <SlideCanvas design={preview} index={current} images={images} ready={ready} width={340} className="rounded-lg shadow-[var(--shadow-card)]" label={`Preview of ${word.toLowerCase()} ${current + 1}`} />
                    {shownSlides.length > 1 && (
                      <>
                        <button
                          type="button"
                          onClick={() => pick(current - 1)}
                          disabled={current === 0}
                          aria-label="Previous slide"
                          className="absolute top-1/2 -left-3 flex size-9 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-surface text-fg shadow-[var(--shadow-card)] disabled:opacity-0"
                        >
                          <ChevronLeft className="size-4" aria-hidden />
                        </button>
                        <button
                          type="button"
                          onClick={() => pick(current + 1)}
                          disabled={current === shownSlides.length - 1}
                          aria-label="Next slide"
                          className="absolute top-1/2 -right-3 flex size-9 -translate-y-1/2 items-center justify-center rounded-full border border-border bg-surface text-fg shadow-[var(--shadow-card)] disabled:opacity-0"
                        >
                          <ChevronRight className="size-4" aria-hidden />
                        </button>
                      </>
                    )}
                  </div>
                  <p className="mt-2 text-center text-xs text-muted">
                    {shownSlides.length > 1 ? `Slide ${current + 1} of ${shownSlides.length} · ` : ""}
                    {frame.width} × {frame.height}
                  </p>
                </>
              )}
            </CardBody>
          </Card>

          <Card className="order-last lg:order-none">
            <CardHeader title="Finish" description={options.post ? undefined : "Nothing is posted until you schedule it."} />
            <CardBody className="space-y-3">
              {showProblems && problems.length > 0 && (
                <div role="alert" className="rounded-2xl border border-border bg-subtle px-3 py-2.5 text-[13px]">
                  <p className="font-medium text-fg">Almost there:</p>
                  <ul className="mt-1 list-disc space-y-0.5 pl-4 text-fg-2">
                    {problems.map((p) => (
                      <li key={p}>{p}</li>
                    ))}
                  </ul>
                </div>
              )}
              {options.post && options.post.mediaCount > 0 && canStore && (
                <div>
                  <p id="replace-label" className="mb-1.5 text-[13px] font-medium text-fg">
                    The post already has {options.post.mediaCount === 1 ? "a file" : `${options.post.mediaCount} files`}
                  </p>
                  <Segmented
                    aria-labelledby="replace-label"
                    value={replace}
                    onChange={setReplace}
                    options={[
                      { value: "replace", label: "Replace them" },
                      { value: "add", label: "Add after them" },
                    ]}
                    className="w-full [&>button]:flex-1 [&>button]:justify-center"
                  />
                  {noRoom && <p className="mt-1.5 text-xs text-warning">{noRoom}</p>}
                </div>
              )}
              {busy ? (
                <div className="space-y-2" role="status" aria-live="polite">
                  <p className="flex items-center justify-between gap-3 text-sm font-medium text-fg">
                    <span>{busy.label}…</span>
                    {busy.fraction !== null && <span className="text-muted tabular">{Math.round(busy.fraction * 100)}%</span>}
                  </p>
                  <Progress value={busy.fraction === null ? 100 : busy.fraction * 100} className={cn(busy.fraction === null && "animate-pulse")} label={busy.label} />
                  {abort.current && (
                    <Button variant="ghost" size="sm" onClick={() => abort.current?.abort()}>
                      Stop
                    </Button>
                  )}
                </div>
              ) : (
                <div className="flex flex-col gap-2">
                  {canStore && (
                    <Button size="lg" onClick={() => void save()} disabled={isVideo && videoOk === false}>
                      {saveLabel}
                    </Button>
                  )}
                  <Button variant={canStore ? "secondary" : "primary"} onClick={() => void download()} disabled={isVideo && videoOk === false}>
                    <Download /> {downloadLabel}
                  </Button>
                </div>
              )}
              <p className="text-xs leading-relaxed text-muted">
                {options.post
                  ? "Saved to your media library and added to the post. You check it there before anything is posted."
                  : canStore
                    ? `Saved to your media library (${isVideo ? "Videos" : "Designs"} folder)${options.can.post ? ", then a draft post opens so you can add the caption." : "."}`
                    : "Downloads go to your computer or phone."}
                {isVideo && " Making the video takes a few seconds per scene."}
              </p>
            </CardBody>
          </Card>
        </div>
      </div>

      <PhotoPicker
        open={pickerFor !== null}
        onOpenChange={(o) => !o && setPickerFor(null)}
        images={library}
        uploadsEnabled={canStore}
        onUploaded={(m) => setExtraImages((s) => [m, ...s.filter((x) => x.id !== m.id)])}
        onPick={(m) => {
          if (pickerFor !== null && slides[pickerFor]) updateSlide(pickerFor, { ...slides[pickerFor]!, kind: "photo", mediaId: m.id });
          setPickerFor(null);
        }}
      />
    </div>
  );
}
