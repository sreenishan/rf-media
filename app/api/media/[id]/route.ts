import { db } from "@/lib/db";
import { getWorkspaceContext } from "@/lib/workspace";
import { getObject, temporaryPublicUrl, viewsByLink } from "@/lib/media";

export const runtime = "nodejs";

/**
 * How long the storage link a viewer is sent to works, and how long their browser may reuse the
 * redirect: most of the link's life, so the library's thumbnails come from the browser's cache
 * instead of being downloaded again every hour (Vercel Blob's Hobby plan includes 10 GB of downloads
 * a month), with an hour to spare for loading or playing the file.
 */
const VIEW_LINK_SECONDS = 6 * 3600;
const REDIRECT_CACHE_SECONDS = VIEW_LINK_SECONDS - 3600;

/**
 * Photos up to this size are sent from the app itself when the Photo and Video makers load them
 * (?canvas=1, see lib/design/images.ts). Drawing a photo on a canvas that can be saved needs CORS, and
 * a same-origin reply needs none, so the makers don't depend on the storage's CORS headers (whether
 * Vercel Blob's signed links send them, or a bucket's policy allows GET). Vercel refuses responses
 * over 4.5 MB, so larger photos still go through the signed link.
 */
const CANVAS_INLINE_MAX_BYTES = 4 * 1024 * 1024;

/** Serves a media file to members of the owning workspace only. */
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ctx = await getWorkspaceContext();
  if (!ctx) return new Response("Unauthorized", { status: 401 });
  const asset = await db.mediaAsset.findFirst({ where: { id, workspaceId: ctx.workspace.id } });
  if (!asset) return new Response("Not found", { status: 404 });
  const forCanvas = new URL(req.url).searchParams.has("canvas") && asset.mimeType.startsWith("image/") && asset.sizeBytes <= CANVAS_INLINE_MAX_BYTES;
  if (viewsByLink && !forCanvas) {
    // Remote storage: the browser fetches the file from a link signed for this one file, so large
    // files and video seeking work.
    const url = await temporaryPublicUrl(asset.storagePath, VIEW_LINK_SECONDS).catch(() => null);
    if (!url) return new Response("File storage is unavailable right now", { status: 503 });
    return new Response(null, { status: 302, headers: { Location: url, "Cache-Control": `private, max-age=${REDIRECT_CACHE_SECONDS}` } });
  }
  try {
    const data = await getObject(asset.storagePath);
    return new Response(new Uint8Array(data), {
      headers: { "Content-Type": asset.mimeType, "Cache-Control": "private, max-age=3600", "Content-Disposition": `inline; filename="${encodeURIComponent(asset.fileName)}"` },
    });
  } catch {
    return new Response("File missing from storage", { status: 410 });
  }
}
