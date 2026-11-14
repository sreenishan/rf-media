import { NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { getWorkspaceContext } from "@/lib/workspace";
import { ALLOWED_MIME, imageSize, putObjectAt, sha256Buffer, sniffMime, uploadPath, uploadsEnabled } from "@/lib/media";
import { assertCan } from "@/lib/billing/entitlements";
import { UserError } from "@/lib/action";
import { toJson } from "@/lib/json";
import { VERIFY_EMAIL_TO_UPLOAD } from "@/lib/direct-upload";
import { allowUpload, isUploadAdmin, reserveUpload, uncountUpload, uploadFinished } from "@/lib/storage-quota";

export const runtime = "nodejs";

/** A file stored by a request that died before adding it to the library is deleted after this (far longer than any request runs). */
const UNFINISHED_AFTER_MS = 15 * 60_000;

/** Multipart upload: file, folder?, tags? (comma separated), width?/height?/duration? (videos, from the browser). */
export async function POST(req: Request) {
  if (!uploadsEnabled) return NextResponse.json({ error: "File uploads aren't set up in this environment yet." }, { status: 503 });
  const ctx = await getWorkspaceContext();
  if (!ctx || !ctx.can("media.manage")) return NextResponse.json({ error: "You don't have permission to upload media." }, { status: 403 });
  if (!ctx.user.emailVerifiedAt) return NextResponse.json({ error: VERIFY_EMAIL_TO_UPLOAD }, { status: 403 });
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
  const admin = isUploadAdmin(ctx.user);
  const usedUp = await allowUpload(ctx.user.id, undefined, { admin });
  if (usedUp) return NextResponse.json({ error: usedUp }, { status: 429 });

  const num = (k: string) => {
    const v = Number(form?.get(k));
    return Number.isFinite(v) && v > 0 && v < 100_000 ? v : null;
  };
  const dims = rule.kind === "image" ? imageSize(buffer) : null;
  const id = randomUUID();
  const rel = uploadPath(ctx.workspace.id, id, rule.ext);
  // Room in the storage limits is held for the file before it's stored (lib/storage-quota). If this
  // request dies before the file is in the library, the hold's cleanup job deletes it.
  const full = await reserveUpload({ workspaceId: ctx.workspace.id, userId: ctx.user.id, storagePath: rel, sizeBytes: buffer.length, deleteUnfinishedAt: new Date(Date.now() + UNFINISHED_AFTER_MS) });
  if (full) {
    // Nothing was stored, so it doesn't count against the monthly uploads.
    await uncountUpload(ctx.user.id, undefined, { admin });
    return NextResponse.json({ error: full }, { status: 413 });
  }
  const storagePath = await putObjectAt(rel, buffer, mime);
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
  await uploadFinished(storagePath);
  return NextResponse.json({ asset });
}
