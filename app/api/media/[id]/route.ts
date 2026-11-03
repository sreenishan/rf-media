import { db } from "@/lib/db";
import { getWorkspaceContext } from "@/lib/workspace";
import { getObject } from "@/lib/media";

export const runtime = "nodejs";

/** Serves a media file to members of the owning workspace only. */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getWorkspaceContext();
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  const asset = await db.mediaAsset.findFirst({ where: { id, workspaceId: ctx.workspace.id } });
  if (!asset) return new Response("Not found", { status: 404 });
  try {
    const data = await getObject(asset.storagePath);
    return new Response(new Uint8Array(data), {
      headers: { "Content-Type": asset.mimeType, "Cache-Control": "private, max-age=3600", "Content-Disposition": `inline; filename="${encodeURIComponent(asset.fileName)}"` },
    });
  } catch {
    return new Response("File missing from storage", { status: 410 });
  }
}
