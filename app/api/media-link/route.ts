import { env } from "@/lib/env";
import { getObject, verifyMediaLink } from "@/lib/media";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
  gif: "image/gif",
  mp4: "video/mp4",
  mov: "video/quicktime",
};

/**
 * Serves a file from local-disk storage for a signed, expiring link (lib/media temporaryPublicUrl), so a
 * platform such as Instagram can download a post's media during local development through a tunnel.
 * With Vercel Blob or S3/R2 storage, platforms get signed links straight to storage instead, and this
 * route is switched off.
 */
export async function GET(req: Request) {
  if (env.STORAGE_DRIVER !== "local") return new Response("Not found", { status: 404 });
  const q = new URL(req.url).searchParams;
  const rel = verifyMediaLink(q.get("p"), q.get("e"), q.get("s"));
  if (!rel) return new Response("This link is invalid or has expired.", { status: 403 });
  try {
    const data = await getObject(rel);
    const ext = rel.split(".").pop()?.toLowerCase() ?? "";
    return new Response(new Uint8Array(data), {
      headers: { "Content-Type": TYPES[ext] ?? "application/octet-stream", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" },
    });
  } catch {
    return new Response("Not found", { status: 404 });
  }
}
