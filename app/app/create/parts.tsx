"use client";

import * as React from "react";
import { ArrowDown, ArrowUp, Check, ImagePlus, Plus, Trash2, X } from "lucide-react";
import { STYLE_LIST } from "@/lib/design/styles";
import { frameFor, renderSlide, type Images } from "@/lib/design/render";
import { KIND_LABELS, emptySlide } from "@/lib/design/slides";
import { MAX_ITEMS, type BrandMark, type Design, type Slide, type SlideKind, type StyleId } from "@/lib/design/types";
import { Button } from "@/components/ui/button";
import { Field, Input, Select, Textarea } from "@/components/ui/input";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { MediaThumb, MediaUploader, type MediaItem } from "@/components/media";
import { cn } from "@/lib/utils";

/** Draws one slide into a canvas at `width` CSS pixels (sharp on high-density screens). */
export function SlideCanvas({ design, index, images, ready, width, className, label }: { design: Design; index: number; images: Images; ready: boolean; width: number; className?: string; label?: string }) {
  const ref = React.useRef<HTMLCanvasElement>(null);
  React.useEffect(() => {
    if (!ready) return;
    const id = requestAnimationFrame(() => {
      const c = ref.current;
      if (!c) return;
      const f = frameFor(design);
      const scale = Math.min(1, (width * Math.min(2, window.devicePixelRatio || 1)) / f.width);
      c.width = Math.round(f.width * scale);
      c.height = Math.round(f.height * scale);
      const ctx = c.getContext("2d");
      if (!ctx) return;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);
      renderSlide(ctx, design, index, { images });
    });
    return () => cancelAnimationFrame(id);
  }, [design, index, images, ready, width]);
  const f = frameFor(design);
  return (
    <div className={cn("relative overflow-hidden bg-subtle", className)} style={{ aspectRatio: `${f.width} / ${f.height}` }}>
      {ready ? (
        <canvas ref={ref} className="block size-full" role={label ? "img" : undefined} aria-label={label} aria-hidden={label ? undefined : true} />
      ) : (
        <div className="absolute inset-0 animate-pulse bg-hover" aria-hidden />
      )}
    </div>
  );
}

export function StylePicker({ value, onChange, design, images, ready }: { value: StyleId; onChange: (s: StyleId) => void; design: Design; images: Images; ready: boolean }) {
  // Tiles redraw after typing settles, so the preview of the slide being edited stays quick.
  const preview = React.useDeferredValue(design);
  const tiles = React.useMemo(() => STYLE_LIST.map((s) => ({ style: s, design: { ...preview, style: s.id, size: "portrait" as const } })), [preview]);
  return (
    <div role="radiogroup" aria-label="Style" className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {tiles.map(({ style, design: d }) => {
        const on = style.id === value;
        return (
          <button
            key={style.id}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(style.id)}
            className={cn(
              "group relative rounded-2xl border p-1.5 text-left transition-colors focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-primary/30",
              on ? "border-primary bg-primary-soft" : "border-border bg-surface hover:border-border-strong hover:bg-subtle",
            )}
          >
            <SlideCanvas design={d} index={0} images={images} ready={ready} width={170} className="rounded-lg" />
            <span className="mt-1.5 flex items-center gap-1.5 px-1 text-[13px] font-semibold text-fg">
              <span className="flex gap-0.5" aria-hidden>
                {style.swatch.map((c) => (
                  <span key={c} className="size-2.5 rounded-full ring-1 ring-black/10" style={{ background: c }} />
                ))}
              </span>
              {style.name}
            </span>
            <span className="block px-1 pb-0.5 text-xs leading-snug text-muted">{style.blurb}</span>
            {on && (
              <span className="absolute top-3 right-3 flex size-6 items-center justify-center rounded-full bg-primary text-white shadow">
                <Check className="size-3.5" aria-hidden />
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

const norm = (w: string) => w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

/** The title's words as toggles, so colouring words needs no typing. */
export function WordChips({ title, highlight, onChange, id }: { title: string; highlight: string; onChange: (h: string) => void; id: string }) {
  const words = title.split(/\s+/).filter((w) => norm(w));
  const chosen = new Set(highlight.split(/[,\n]/).flatMap((p) => p.split(/\s+/)).map(norm).filter(Boolean));
  if (!words.length) return null;
  const toggle = (w: string) => {
    const k = norm(w);
    const next = new Set(chosen);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    // Keep the title's order so the saved value reads naturally.
    onChange(words.map(norm).filter((x, i, a) => next.has(x) && a.indexOf(x) === i).join(", "));
  };
  return (
    <div>
      <p id={id} className="mb-1.5 text-xs text-muted">
        Tap words to colour them
      </p>
      <div role="group" aria-labelledby={id} className="flex flex-wrap gap-1.5">
        {words.map((w, i) => {
          const on = chosen.has(norm(w));
          return (
            <button
              key={`${w}-${i}`}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(w)}
              className={cn(
                "h-8 rounded-full border px-3 text-[13px] font-medium transition-colors sm:h-7 sm:px-2.5",
                on ? "border-primary bg-primary text-primary-fg" : "border-border bg-surface text-fg-2 hover:bg-subtle",
              )}
            >
              {w}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const KIND_ORDER: SlideKind[] = ["cover", "list", "statement", "cta", "photo"];

export function SlideEditor({
  slide,
  index,
  count,
  style,
  onChange,
  onMove,
  onRemove,
  onPickPhoto,
  photoName,
  allowPhoto,
  noun = "slide",
}: {
  slide: Slide;
  index: number;
  count: number;
  style: StyleId;
  onChange: (s: Slide) => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
  onPickPhoto: () => void;
  photoName: string | null;
  allowPhoto: boolean;
  /** "scene" in the video maker. */
  noun?: "slide" | "scene";
}) {
  const id = `slide-${index}`;
  const set = <K extends keyof Slide>(k: K, v: Slide[K]) => onChange({ ...slide, [k]: v });
  const titleLabel = { cover: "Headline", list: "Heading", statement: "Big message", cta: "Closing line", photo: "Words on the photo" }[slide.kind];
  const subLabel = { cover: "Line under the headline", list: "", statement: "Sentence under it", cta: "Small line under it", photo: "Small line under it" }[slide.kind];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-2">
        <Field label={`Type of ${noun}`} htmlFor={`${id}-kind`} className="min-w-0 flex-1 basis-48">
          <Select id={`${id}-kind`} value={slide.kind} onChange={(e) => onChange({ ...emptySlide(e.target.value as SlideKind), ...slide, kind: e.target.value as SlideKind, items: e.target.value === "list" && !slide.items.length ? emptySlide("list").items : slide.items })}>
            {KIND_ORDER.filter((k) => allowPhoto || k !== "photo" || slide.kind === "photo").map((k) => (
              <option key={k} value={k}>
                {KIND_LABELS[k].label}: {KIND_LABELS[k].hint}
              </option>
            ))}
          </Select>
        </Field>
        {count > 1 && (
          <div className="flex gap-1">
            <Button variant="secondary" size="icon" onClick={() => onMove(-1)} disabled={index === 0} aria-label={`Move ${noun} ${index + 1} up`}>
              <ArrowUp />
            </Button>
            <Button variant="secondary" size="icon" onClick={() => onMove(1)} disabled={index === count - 1} aria-label={`Move ${noun} ${index + 1} down`}>
              <ArrowDown />
            </Button>
            <Button variant="danger-ghost" size="icon" onClick={onRemove} aria-label={`Remove ${noun} ${index + 1}`}>
              <Trash2 />
            </Button>
          </div>
        )}
      </div>

      {slide.kind === "photo" && (
        <div className="flex flex-wrap items-center gap-3 rounded-2xl border border-border bg-subtle p-3">
          {slide.mediaId ? <MediaThumb asset={{ id: slide.mediaId, mimeType: "image/jpeg", fileName: photoName ?? "Photo" }} className="size-14 rounded-md" /> : <span className="flex size-14 items-center justify-center rounded-md bg-hover text-muted"><ImagePlus className="size-5" aria-hidden /></span>}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium text-fg">{slide.mediaId ? (photoName ?? "Photo chosen") : "No photo yet"}</p>
            <p className="text-xs text-muted">Pick one from your media library or upload a new one.</p>
          </div>
          <Button variant="secondary" size="sm" onClick={onPickPhoto}>
            <ImagePlus /> {slide.mediaId ? "Change photo" : "Choose photo"}
          </Button>
        </div>
      )}

      {(slide.kind === "cover" || slide.kind === "photo") && (
        <Field label="Small label above" htmlFor={`${id}-kicker`} optional hint="2 to 4 words, e.g. New this week">
          <Input id={`${id}-kicker`} value={slide.kicker} maxLength={40} onChange={(e) => set("kicker", e.target.value)} />
        </Field>
      )}

      <div className="space-y-2">
        <Field label={titleLabel} htmlFor={`${id}-title`} hint={slide.kind === "photo" ? "Optional. Leave empty for just your photo and name." : "Short is best: up to about 8 words. Press Enter for a new line."}>
          <Textarea id={`${id}-title`} className="min-h-16" value={slide.title} maxLength={140} onChange={(e) => set("title", e.target.value)} />
        </Field>
        <WordChips title={slide.title} highlight={slide.highlight} onChange={(h) => set("highlight", h)} id={`${id}-hl`} />
      </div>

      {slide.kind === "list" && (
        <fieldset className="space-y-2">
          <legend className="mb-1.5 text-[13px] font-medium text-fg">Points</legend>
          {slide.items.map((it, k) => (
            <div key={k} className="flex items-start gap-2">
              <span className="mt-2.5 w-5 shrink-0 text-right text-xs font-semibold text-muted tabular" aria-hidden>
                {k + 1}
              </span>
              <div className="grid min-w-0 flex-1 gap-1.5 sm:grid-cols-2">
                <Input aria-label={`Point ${k + 1}`} placeholder="Point" value={it.text} maxLength={60} onChange={(e) => set("items", slide.items.map((x, j) => (j === k ? { ...x, text: e.target.value } : x)))} />
                <Input aria-label={`Point ${k + 1} detail`} placeholder="Small detail (optional)" value={it.detail} maxLength={90} onChange={(e) => set("items", slide.items.map((x, j) => (j === k ? { ...x, detail: e.target.value } : x)))} />
              </div>
              <Button variant="ghost" size="icon" onClick={() => set("items", slide.items.filter((_, j) => j !== k))} disabled={slide.items.length <= 1} aria-label={`Remove point ${k + 1}`}>
                <X />
              </Button>
            </div>
          ))}
          {slide.items.length < MAX_ITEMS && (
            <Button variant="secondary" size="sm" onClick={() => set("items", [...slide.items, { text: "", detail: "" }])}>
              <Plus /> Add a point
            </Button>
          )}
        </fieldset>
      )}

      {slide.kind === "statement" && (
        <Field label="Tags" htmlFor={`${id}-tags`} optional hint="Up to 3, separated by commas, e.g. Sourdough, Pastries, Coffee">
          <Input id={`${id}-tags`} value={slide.tags.join(", ")} maxLength={80} onChange={(e) => set("tags", e.target.value.split(",").map((t) => t.trimStart()).slice(0, 3))} />
        </Field>
      )}

      {subLabel && (
        <Field label={subLabel} htmlFor={`${id}-sub`} optional hint={slide.kind === "cta" ? "The button under it says Follow with your handle automatically." : undefined}>
          <Textarea id={`${id}-sub`} className="min-h-14" value={slide.sub} maxLength={160} onChange={(e) => set("sub", e.target.value)} />
        </Field>
      )}

      {slide.kind === "cover" && style === "notebook" && (
        <Field label="Handwritten note" htmlFor={`${id}-note`} optional hint="A few words in red ink next to the drawing">
          <Input id={`${id}-note`} value={slide.note} maxLength={30} onChange={(e) => set("note", e.target.value)} />
        </Field>
      )}
    </div>
  );
}

/** Choose a photo from the library, or upload a new one. */
export function PhotoPicker({
  open,
  onOpenChange,
  images,
  onPick,
  onUploaded,
  uploadsEnabled,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  images: MediaItem[];
  onPick: (m: MediaItem) => void;
  onUploaded: (m: MediaItem) => void;
  uploadsEnabled: boolean;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent title="Choose a photo" description="Photos from your media library. Upload a new one if it isn't here." className="sm:max-w-2xl">
        <div className="space-y-4">
          <MediaUploader
            compact
            folder="Photos"
            disabled={!uploadsEnabled}
            onUploaded={(m) => {
              if (!m.mimeType.startsWith("image/")) return;
              onUploaded(m);
              onPick(m);
            }}
          />
          {images.length > 0 ? (
            <ul className="grid grid-cols-3 gap-2 sm:grid-cols-5">
              {images.map((m) => (
                <li key={m.id}>
                  <button type="button" onClick={() => onPick(m)} className="block w-full overflow-hidden rounded-lg ring-1 ring-border transition hover:ring-2 hover:ring-primary focus-visible:ring-3 focus-visible:ring-primary/40 focus-visible:outline-none" aria-label={`Use ${m.fileName}`}>
                    <MediaThumb asset={m} className="aspect-square w-full" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted">No photos in your library yet.</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function BrandFields({ brand, onChange, accounts }: { brand: BrandMark; onChange: (b: BrandMark) => void; accounts: { username: string; platform: string }[] }) {
  const set = <K extends keyof BrandMark>(k: K, v: BrandMark[K]) => onChange({ ...brand, [k]: v });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="Name" htmlFor="brand-name" hint="Shown at the top of every slide">
        <Input id="brand-name" value={brand.name} maxLength={40} onChange={(e) => set("name", e.target.value)} />
      </Field>
      <Field label="Badge letters" htmlFor="brand-initials" hint="1 to 3 letters in the square">
        <Input id="brand-initials" value={brand.initials} maxLength={3} onChange={(e) => set("initials", e.target.value.toUpperCase())} />
      </Field>
      <Field label="Handle" htmlFor="brand-handle" hint="Without the @" optional>
        <Input id="brand-handle" list="brand-handles" value={brand.handle} maxLength={40} onChange={(e) => set("handle", e.target.value.replace(/^@/, "").trim())} />
      </Field>
      <datalist id="brand-handles">
        {accounts.map((a) => (
          <option key={`${a.platform}-${a.username}`} value={a.username} />
        ))}
      </datalist>
      <Field label="Website" htmlFor="brand-site" optional>
        <Input id="brand-site" value={brand.site} maxLength={60} placeholder="yourbusiness.com" onChange={(e) => set("site", e.target.value.replace(/^https?:\/\//i, "").trim())} />
      </Field>
      <Field label="Badge colour" htmlFor="brand-color" optional hint="Leave as is to use the style's colour">
        <div className="flex items-center gap-2">
          <input id="brand-color" type="color" value={brand.color || "#e8323b"} onChange={(e) => set("color", e.target.value)} className="h-11 w-14 cursor-pointer rounded-2xl border border-border bg-surface p-1 sm:h-9" />
          {brand.color && (
            <Button variant="ghost" size="sm" onClick={() => set("color", "")}>
              Use the style&apos;s colour
            </Button>
          )}
        </div>
      </Field>
    </div>
  );
}
