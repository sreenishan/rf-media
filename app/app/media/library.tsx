"use client";

import * as React from "react";
import Link from "next/link";
import { CheckCircle2, Folder, ImageIcon, Search, Trash2, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Dialog, DialogContent, ConfirmDialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { EmptyState } from "@/components/ui/misc";
import { Segmented } from "@/components/ui/tabs";
import { TagInput } from "@/components/tag-input";
import { MediaThumb, MediaUploader, mediaMeta, type MediaItem } from "@/components/media";
import { StatusBadge } from "@/components/domain";
import { useAction } from "@/components/use-action";
import { platformList } from "@/lib/platforms";
import { cn, formatDate } from "@/lib/utils";
import { deleteAsset, updateAsset } from "./actions";

function aspect(a: MediaItem) {
  if (!a.width || !a.height) return null;
  const r = a.width / a.height;
  const known: [string, number][] = [["1:1", 1], ["4:5", 0.8], ["2:3", 2 / 3], ["9:16", 9 / 16], ["16:9", 16 / 9], ["1.91:1", 1.91]];
  const best = known.reduce((x, y) => (Math.abs(y[1] - r) < Math.abs(x[1] - r) ? y : x));
  return Math.abs(best[1] - r) / best[1] < 0.03 ? best[0] : null;
}

/** Per-platform compatibility based on configured limits. */
function compatibility(a: MediaItem) {
  const isVideo = a.mimeType.startsWith("video/");
  const ratio = aspect(a);
  return platformList.map((p) => {
    const issues: string[] = [];
    const mb = a.sizeBytes / (1024 * 1024);
    if (isVideo && mb > p.media.maxVideoMB) issues.push(`over ${p.media.maxVideoMB} MB`);
    if (!isVideo && mb > p.media.maxImageMB) issues.push(`over ${p.media.maxImageMB} MB`);
    if (isVideo && a.durationSeconds && a.durationSeconds > p.media.videoMaxSeconds) issues.push(`longer than ${Math.round(p.media.videoMaxSeconds / 60)} min`);
    if (ratio && !p.media.aspectRatios.includes(ratio)) issues.push(`${ratio} isn't a recommended ratio`);
    if (!ratio && a.width) issues.push("unusual aspect ratio (may be cropped)");
    return { platform: p.name, ok: issues.length === 0, issues };
  });
}

export function MediaLibrary({ initial, canManage, usage, uploadsEnabled = true }: { initial: MediaItem[]; canManage: boolean; usage: Record<string, { id: string; title: string; status: string }[]>; uploadsEnabled?: boolean }) {
  const [assets, setAssets] = React.useState(initial);
  const [folder, setFolder] = React.useState("all");
  const [kind, setKind] = React.useState<"all" | "image" | "video">("all");
  const [q, setQ] = React.useState("");
  const [selected, setSelected] = React.useState<MediaItem | null>(null);
  React.useEffect(() => setAssets(initial), [initial]);

  const empty = assets.length === 0;
  // The toolbar hides while the library is empty, so drop any filters left over from the last file
  // (otherwise a stale, invisible folder filter would decide where the next upload goes).
  React.useEffect(() => {
    if (!empty) return;
    setQ("");
    setFolder("all");
    setKind("all");
  }, [empty]);
  const clearFilters = () => {
    setQ("");
    setFolder("all");
    setKind("all");
  };

  const folders = [...new Set(assets.map((a) => a.folder))].sort();
  const filtered = assets.filter(
    (a) =>
      (folder === "all" || a.folder === folder) &&
      (kind === "all" || a.mimeType.startsWith(kind)) &&
      (!q || `${a.fileName} ${a.tags.join(" ")}`.toLowerCase().includes(q.toLowerCase())),
  );

  return (
    <div className="space-y-5">
      {/* Full-size dropzone while the library is empty (it is the empty state); compact once files exist. */}
      {canManage && (
        <MediaUploader
          compact={!empty}
          disabled={!uploadsEnabled}
          folder={!empty && folder !== "all" ? folder : undefined}
          onUploaded={(a) => setAssets((s) => (s.some((x) => x.id === a.id) ? s : [a, ...s]))}
        />
      )}

      {!empty && (
        <div className="flex flex-wrap items-center gap-2 md:flex-nowrap md:gap-3">
          <div className="relative w-full md:w-auto md:max-w-xs md:flex-1">
            <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-faint" />
            <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or tag" className="pl-9" aria-label="Search media" />
          </div>
          <Select value={folder} onChange={(e) => setFolder(e.target.value)} className="min-w-0 flex-1 md:w-48 md:flex-none" aria-label="Folder">
            <option value="all">All folders</option>
            {folders.map((f) => (
              <option key={f}>{f}</option>
            ))}
          </Select>
          <Segmented
            label="File type"
            className="shrink-0"
            value={kind}
            onChange={setKind}
            options={[{ value: "all", label: "All" }, { value: "image", label: "Images" }, { value: "video", label: "Videos" }]}
          />
          <p className="ml-auto shrink-0 text-xs text-muted tabular" aria-live="polite">
            {filtered.length} files
          </p>
        </div>
      )}

      {filtered.length === 0 ? (
        empty ? (
          // With upload rights the dropzone above already is the empty state.
          !canManage && (
            <Card>
              <EmptyState icon={ImageIcon} title="Your library is empty" description="Files your team uploads will appear here." />
            </Card>
          )
        ) : (
          <Card>
            <EmptyState
              icon={ImageIcon}
              title="No files match these filters"
              description="Try a different folder, type or search."
              action={
                <Button variant="secondary" size="sm" onClick={clearFilters}>
                  Clear filters
                </Button>
              }
            />
          </Card>
        )
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {filtered.map((a) => (
            <li key={a.id}>
              <button onClick={() => setSelected(a)} className="group block w-full overflow-hidden rounded-xl border border-border bg-surface text-left shadow-[var(--shadow-card)] transition hover:border-border-strong">
                <MediaThumb asset={a} className="aspect-square" />
                <div className="px-3 py-2">
                  <p className="truncate text-[13px] font-medium text-fg">{a.fileName}</p>
                  <p className="truncate text-[11px] text-muted">{mediaMeta(a)}</p>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}

      {selected && (
        <AssetDialog
          asset={selected}
          usedBy={usage[selected.id] ?? []}
          canManage={canManage}
          onClose={() => setSelected(null)}
          onChanged={(a) => {
            setAssets((s) => (a ? s.map((x) => (x.id === a.id ? a : x)) : s.filter((x) => x.id !== selected.id)));
            setSelected(a);
          }}
        />
      )}
    </div>
  );
}

function AssetDialog({
  asset,
  usedBy,
  canManage,
  onClose,
  onChanged,
}: {
  asset: MediaItem;
  usedBy: { id: string; title: string; status: string }[];
  canManage: boolean;
  onClose: () => void;
  onChanged: (a: MediaItem | null) => void;
}) {
  const [folder, setFolder] = React.useState(asset.folder);
  const [tags, setTags] = React.useState(asset.tags);
  const save = useAction(updateAsset, { onSuccess: () => onChanged({ ...asset, folder, tags }) });
  const del = useAction(deleteAsset, { onSuccess: () => onChanged(null) });
  const compat = compatibility(asset);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent title={asset.fileName} description={`${mediaMeta(asset)} · Uploaded ${formatDate(asset.createdAt)}`} className="max-w-3xl">
        <div className="grid gap-5 md:grid-cols-[1fr_280px]">
          <div className="overflow-hidden rounded-lg border border-border bg-subtle">
            {asset.mimeType.startsWith("video/") ? (
              <video src={`/api/media/${asset.id}`} controls className="max-h-[420px] w-full bg-black" />
            ) : (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={`/api/media/${asset.id}`} alt={asset.fileName} className="max-h-[420px] w-full object-contain" />
            )}
          </div>
          <div className="space-y-4">
            <fieldset disabled={!canManage} className="space-y-3">
              <Field label="Folder" htmlFor="folder">
                <Input id="folder" value={folder} onChange={(e) => setFolder(e.target.value)} />
              </Field>
              <Field label="Tags" htmlFor="tags">
                <TagInput id="tags" value={tags} onChange={setTags} placeholder="Add a tag" />
              </Field>
              {canManage && (
                <Button size="sm" loading={save.pending} onClick={() => save.run({ id: asset.id, folder, tags })}>
                  <Folder /> Save details
                </Button>
              )}
            </fieldset>
            <div>
              <p className="mb-1.5 text-xs font-medium text-muted">Platform check</p>
              <ul className="space-y-1">
                {compat.map((c) => (
                  <li key={c.platform} className="flex items-start gap-2 text-xs">
                    {c.ok ? <CheckCircle2 className="mt-px size-3.5 shrink-0 text-success" /> : <XCircle className="mt-px size-3.5 shrink-0 text-warning" />}
                    <span className={cn(c.ok ? "text-fg-2" : "text-fg")}>
                      {c.platform}
                      {!c.ok && <span className="text-muted"> — {c.issues.join(", ")}</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
            <div>
              <p className="mb-1.5 text-xs font-medium text-muted">Used in</p>
              {usedBy.length === 0 ? (
                <p className="text-xs text-muted">Not used in any post yet.</p>
              ) : (
                <ul className="space-y-1.5">
                  {usedBy.map((u) => (
                    <li key={u.id} className="flex items-center justify-between gap-2 text-xs">
                      <Link href={`/app/studio/${u.id}`} className="truncate text-primary hover:underline">
                        {u.title}
                      </Link>
                      <StatusBadge status={u.status} />
                    </li>
                  ))}
                </ul>
              )}
            </div>
            {canManage && (
              <ConfirmDialog
                trigger={
                  <Button variant="danger-ghost" size="sm">
                    <Trash2 /> Delete file
                  </Button>
                }
                title="Delete this file?"
                description="It will be removed from your library and from any drafts that use it. Files used by scheduled posts can't be deleted."
                confirmLabel="Delete"
                onConfirm={() => del.run({ id: asset.id })}
              />
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}
