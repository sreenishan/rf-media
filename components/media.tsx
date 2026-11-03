"use client";

import * as React from "react";
import { Film, UploadCloud } from "lucide-react";
import { toast } from "sonner";
import { cn, formatBytes } from "@/lib/utils";
import { Button } from "@/components/ui/button";

export type MediaItem = {
  id: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationSeconds: number | null;
  folder: string;
  tags: string[];
  createdAt: string;
};

export function MediaThumb({ asset, className }: { asset: Pick<MediaItem, "id" | "mimeType" | "fileName">; className?: string }) {
  const isVideo = asset.mimeType.startsWith("video/");
  return (
    <div className={cn("relative overflow-hidden bg-subtle", className)}>
      {isVideo ? (
        <>
          <video src={`/api/media/${asset.id}#t=0.5`} className="size-full object-cover" muted preload="metadata" />
          <span className="absolute right-1.5 bottom-1.5 rounded bg-zinc-900/75 p-1 text-white">
            <Film className="size-3" />
          </span>
        </>
      ) : (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={`/api/media/${asset.id}`} alt={asset.fileName} className="size-full object-cover" loading="lazy" />
      )}
    </div>
  );
}

async function readVideoMeta(file: File): Promise<{ width?: number; height?: number; duration?: number }> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const v = document.createElement("video");
    v.preload = "metadata";
    v.onloadedmetadata = () => {
      resolve({ width: v.videoWidth, height: v.videoHeight, duration: v.duration });
      URL.revokeObjectURL(url);
    };
    v.onerror = () => resolve({});
    v.src = url;
  });
}

/** Drag-and-drop uploader posting to /api/media. */
export function MediaUploader({ folder, onUploaded, compact, disabled }: { folder?: string; onUploaded: (asset: MediaItem) => void; compact?: boolean; disabled?: boolean }) {
  const [dragging, setDragging] = React.useState(false);
  const [uploading, setUploading] = React.useState<{ name: string; done: boolean }[]>([]);
  const input = React.useRef<HTMLInputElement>(null);

  const upload = async (files: FileList | File[]) => {
    const list = Array.from(files).slice(0, 10);
    setUploading(list.map((f) => ({ name: f.name, done: false })));
    for (const [i, file] of list.entries()) {
      const form = new FormData();
      form.set("file", file);
      if (folder) form.set("folder", folder);
      if (file.type.startsWith("video/")) {
        const meta = await readVideoMeta(file);
        if (meta.width) form.set("width", String(meta.width));
        if (meta.height) form.set("height", String(meta.height));
        if (meta.duration) form.set("duration", String(meta.duration));
      }
      try {
        const res = await fetch("/api/media", { method: "POST", body: form });
        const json = await res.json();
        if (!res.ok) toast.error(`${file.name}: ${json.error ?? "Upload failed"}`);
        else {
          if (json.duplicate) toast.info(`${file.name} is already in your library.`);
          onUploaded({ ...json.asset, tags: JSON.parse(json.asset.tags ?? "[]"), createdAt: json.asset.createdAt });
        }
      } catch {
        toast.error(`${file.name}: network error, please retry.`);
      }
      setUploading((u) => u.map((x, j) => (j === i ? { ...x, done: true } : x)));
    }
    setTimeout(() => setUploading([]), 800);
  };

  const busy = uploading.some((u) => !u.done);
  if (disabled) {
    return (
      <div className={cn("flex flex-col items-center justify-center rounded-xl border border-dashed border-border-strong bg-subtle text-center", compact ? "px-4 py-5" : "px-6 py-10")}>
        <UploadCloud className="size-6 text-faint" />
        <p className="mt-2 text-sm font-medium text-fg">File uploads aren&apos;t set up in this environment yet</p>
        <p className="mt-0.5 max-w-sm text-xs text-muted">An administrator needs to connect file storage. You can still create, schedule and publish text posts.</p>
      </div>
    );
  }
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (e.dataTransfer.files.length) upload(e.dataTransfer.files);
      }}
      className={cn(
        "flex flex-col items-center justify-center rounded-xl border border-dashed text-center transition-colors",
        compact ? "px-4 py-5" : "px-6 py-10",
        dragging ? "border-primary bg-primary-soft" : "border-border-strong bg-surface hover:bg-subtle",
      )}
    >
      <UploadCloud className={cn("text-muted", compact ? "size-5" : "size-7")} />
      <p className="mt-2 text-sm font-medium text-fg">
        {busy ? `Uploading ${uploading.filter((u) => u.done).length + 1} of ${uploading.length}…` : "Drop images or videos here"}
      </p>
      <p className="mt-0.5 text-xs text-muted">JPG, PNG, WebP, GIF up to 20 MB · MP4, MOV up to 300 MB</p>
      <Button
        size={compact ? "sm" : "md"}
        variant={compact ? "secondary" : "primary"}
        disabled={busy}
        onClick={() => input.current?.click()}
        className="mt-3"
      >
        Choose files
      </Button>
      <input
        ref={input}
        type="file"
        multiple
        accept="image/jpeg,image/png,image/webp,image/gif,video/mp4,video/quicktime"
        className="sr-only"
        onChange={(e) => e.target.files && upload(e.target.files)}
      />
    </div>
  );
}

export function mediaMeta(a: Pick<MediaItem, "width" | "height" | "sizeBytes" | "durationSeconds">) {
  return [a.width && a.height ? `${a.width}×${a.height}` : null, a.durationSeconds ? `${Math.round(a.durationSeconds)}s` : null, formatBytes(a.sizeBytes)].filter(Boolean).join(" · ");
}
