import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { stringList } from "@/lib/json";
import { uploadsEnabled } from "@/lib/media";
import { PageHeader } from "@/components/ui/misc";
import { MediaLibrary } from "./library";

export const metadata = { title: "Photos & videos" };

export default async function MediaPage() {
  const ctx = await requireWorkspace();
  const [assets, content] = await Promise.all([
    db.mediaAsset.findMany({ where: { workspaceId: ctx.workspace.id }, orderBy: { createdAt: "desc" }, take: 500 }),
    db.contentItem.findMany({
      where: { workspaceId: ctx.workspace.id, mediaAssetIds: { not: "[]" } },
      select: { id: true, title: true, hook: true, status: true, mediaAssetIds: true },
    }),
  ]);
  const usage: Record<string, { id: string; title: string; status: string }[]> = {};
  for (const c of content) {
    for (const mid of stringList(c.mediaAssetIds)) (usage[mid] ??= []).push({ id: c.id, title: c.title || c.hook || "Untitled post", status: c.status });
  }
  return (
    <>
      <PageHeader title="Photos & videos" description="Your media library. Upload photos and videos, or find the designs and videos you made in Create. We check sizes and formats for each platform before you schedule." />
      <MediaLibrary
        canManage={ctx.can("media.manage")}
        uploadsEnabled={uploadsEnabled}
        usage={usage}
        initial={assets.map((a) => ({
          id: a.id,
          fileName: a.fileName,
          mimeType: a.mimeType,
          sizeBytes: a.sizeBytes,
          width: a.width,
          height: a.height,
          durationSeconds: a.durationSeconds,
          folder: a.folder,
          tags: stringList(a.tags),
          createdAt: a.createdAt.toISOString(),
        }))}
      />
    </>
  );
}
