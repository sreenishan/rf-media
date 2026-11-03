import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { getWorkspaceContext } from "@/lib/workspace";
import { ALLOWED_MIME, imageSize, putObject, sha256Buffer, sniffMime, uploadsEnabled } from "@/lib/media";
import { assertCan } from "@/lib/billing/entitlements";
import { UserError } from "@/lib/action";
import { toJson } from "@/lib/json";

export const runtime = "nodejs";

/** Multipart upload: file, folder?, tags? (comma separated), width?/height?/duration? (videos, from the browser). */
export async function POST(req: Request) {
  if (!uploadsEnabled) return NextResponse.json({ error: "File uploads aren't set up in this environment yet." }, { status: 503 });
  const ctx = await getWorkspaceContext();
  if (!ctx || !ctx.can("media.manage")) return NextResponse.json({ error: "You don't have permission to upload media." }, { status: 403 });
  try {
    await assertCan(ctx.workspace.id, { write: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof UserError ? e.message : "Not allowed" }, { status: 402 });
  }
  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose a file to upload." }, { status: 400 });
  const buffer = Buffer.from(await file.arrayBuffer());
  const mime = sniffMime(buffer);
  const rule = mime ? ALLOWED_MIME[mime] : undefined;
  if (!mime || !rule) return NextResponse.json({ error: "Unsupported file type. Use JPG, PNG, WebP, GIF, MP4 or MOV." }, { status: 415 });
  if (buffer.length > rule.maxMB * 1024 * 1024) return NextResponse.json({ error: `File is too large. Max ${rule.maxMB} MB for this type.` }, { status: 413 });

  const sha = sha256Buffer(buffer);
  const duplicate = await db.mediaAsset.findFirst({ where: { workspaceId: ctx.workspace.id, sha256: sha } });
  if (duplicate) return NextResponse.json({ asset: duplicate, duplicate: true });

  const num = (k: string) => {
    const v = Number(form?.get(k));
    return Number.isFinite(v) && v > 0 && v < 100_000 ? v : null;
  };
  const dims = rule.kind === "image" ? imageSize(buffer) : null;
  const id = randomUUID();
  const storagePath = await putObject(ctx.workspace.id, id, rule.ext, buffer, mime);
  const tags = String(form?.get("tags") ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean)
    .slice(0, 20);
  const asset = await db.mediaAsset.create({
    data: {
      id,
      workspaceId: ctx.workspace.id,
      storagePath,
      fileName: file.name.slice(0, 200) || `upload.${rule.ext}`,
      mimeType: mime,
      sizeBytes: buffer.length,
      width: dims?.width ?? num("width"),
      height: dims?.height ?? num("height"),
      durationSeconds: rule.kind === "video" ? num("duration") : null,
      folder: String(form?.get("folder") || "General").slice(0, 60),
      tags: toJson(tags),
      sha256: sha,
      createdById: ctx.user.id,
    },
  });
  return NextResponse.json({ asset });
}
