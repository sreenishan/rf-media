import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { signValue, verifySignedValue } from "@/lib/crypto";
import { toJson } from "@/lib/json";
import { ALLOWED_MIME, directUploadsEnabled, imageSize, objectSize, presignedUpload, readObjectStart, removeObject, sniffMime } from "@/lib/media";
import { allowUpload, cancelUpload, reserveUpload, uncountUpload, uploadFinished } from "@/lib/storage-quota";

/**
 * Uploads that go straight from the browser to storage, Vercel Blob or an S3/R2 bucket (Vercel
 * refuses requests over 4.5 MB, so large files can't pass through the app):
 *
 * 1. start: the app checks the file's type and size, that the person hasn't used up their uploads
 *    (or the store its uploads for the month), and that the storage limits have room for it
 *    (lib/storage-quota, which holds that room). It returns a link valid for this one file
 *    (lib/media presignedUpload), plus a signed ticket naming where it will be stored.
 * 2. The browser PUTs the file to storage.
 * 3. finish: the app checks the file arrived with that size and really is an image or video
 *    (from its first bytes), then adds it to the media library.
 *
 * The ticket is signed, so finish can only register the file its own start issued, in the same
 * workspace, for the same person. An upload that's never finished (abandoned, or its finish never
 * arrived) is deleted by its cleanup job 10 minutes after the ticket expires.
 */
export class UploadError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

/** admin: a site admin (SUPERADMIN_EMAILS), who may use the store's reserved uploads. */
type Actor = { workspaceId: string; userId: string; admin?: boolean };

type Ticket = { w: string; u: string; id: string; ext: string; mime: string; size: number; sha: string | null; exp: number };

const TICKET_TTL_MS = 60 * 60_000;
/** An unfinished upload is deleted this long after its ticket expires, by when it can't be finished any more. */
const CLEANUP_AFTER_EXPIRY_MS = 10 * 60_000;
/** Enough of the file to recognise it and read an image's size (a JPEG's size can follow up to 64 KB of photo details). */
const SNIFF_BYTES = 256 * 1024;

/**
 * Uploading takes a verified email address, both ways (straight to storage, or through POST
 * /api/media), as scheduling does: sign-up is open, and every workspace shares one file store.
 */
export const VERIFY_EMAIL_TO_UPLOAD = "Verify your email address before uploading files.";

function issueTicket(t: Ticket): string {
  const body = Buffer.from(JSON.stringify(t)).toString("base64url");
  return `${body}.${signValue("media-upload", body)}`;
}

function readTicket(token: unknown, now = Date.now()): Ticket | null {
  if (typeof token !== "string" || token.length > 2000) return null;
  const [body, sig] = token.split(".");
  if (!body || !sig || !verifySignedValue("media-upload", body, sig)) return null;
  try {
    const t = JSON.parse(Buffer.from(body, "base64url").toString("utf8")) as Ticket;
    return t.exp > now ? t : null;
  } catch {
    return null;
  }
}

const storagePath = (t: Pick<Ticket, "w" | "id" | "ext">) => `${t.w}/${t.id}.${t.ext}`;

export type StartInput = { fileName: string; mimeType: string; sizeBytes: number; sha256?: string | null };
export type StartResult =
  | { direct: false }
  | { direct: true; duplicate: Awaited<ReturnType<typeof db.mediaAsset.findFirst>> }
  | { direct: true; uploadUrl: string; headers: Record<string, string>; token: string };

export async function startDirectUpload(actor: Actor, input: StartInput): Promise<StartResult> {
  // Local disk can only be written through the app, which has no size limit outside Vercel.
  if (!directUploadsEnabled) return { direct: false };
  const rule = ALLOWED_MIME[input.mimeType];
  if (!rule) throw new UploadError("Unsupported file type. Use JPG, PNG, WebP, GIF, MP4 or MOV.", 415);
  if (!Number.isInteger(input.sizeBytes) || input.sizeBytes <= 0) throw new UploadError("This file is empty.", 400);
  if (input.sizeBytes > rule.maxMB * 1024 * 1024) throw new UploadError(`File is too large. Max ${rule.maxMB} MB for this type.`, 413);

  const sha = typeof input.sha256 === "string" && /^[0-9a-f]{64}$/.test(input.sha256) ? input.sha256 : null;
  if (sha) {
    const duplicate = await db.mediaAsset.findFirst({ where: { workspaceId: actor.workspaceId, sha256: sha } });
    if (duplicate) return { direct: true, duplicate };
  }
  const usedUp = await allowUpload(actor.userId, undefined, { admin: actor.admin });
  if (usedUp) throw new UploadError(usedUp, 429);

  const ticket: Ticket = { w: actor.workspaceId, u: actor.userId, id: randomUUID(), ext: rule.ext, mime: input.mimeType, size: input.sizeBytes, sha, exp: Date.now() + TICKET_TTL_MS };
  const rel = storagePath(ticket);
  // Room is held before the link exists. The hold is the upload's cleanup job: it deletes the file
  // if the upload is never finished, so an abandoned upload can't sit in storage for good.
  const full = await reserveUpload({ workspaceId: actor.workspaceId, userId: actor.userId, storagePath: rel, sizeBytes: input.sizeBytes, deleteUnfinishedAt: new Date(ticket.exp + CLEANUP_AFTER_EXPIRY_MS) });
  if (full) {
    await uncountUpload(actor.userId, undefined, { admin: actor.admin });
    throw new UploadError(full, 413);
  }
  try {
    const link = await presignedUpload(rel, input.mimeType, input.sizeBytes);
    return { direct: true, uploadUrl: link.url, headers: link.headers, token: issueTicket(ticket) };
  } catch (err) {
    // No link, so nothing can arrive: there's nothing to hold or clean up, and nothing to count.
    await cancelUpload(rel).catch(() => undefined);
    await uncountUpload(actor.userId, undefined, { admin: actor.admin });
    throw err;
  }
}

export type FinishInput = { token: string; fileName: string; folder?: string; tags?: string[]; width?: number | null; height?: number | null; duration?: number | null };

const dimension = (v: number | null | undefined) => (typeof v === "number" && Number.isFinite(v) && v > 0 && v < 100_000 ? v : null);

export async function finishDirectUpload(actor: Actor, input: FinishInput) {
  const t = readTicket(input.token);
  if (!t) throw new UploadError("This upload expired. Upload the file again.", 400);
  if (t.w !== actor.workspaceId || t.u !== actor.userId) throw new UploadError("This upload belongs to someone else.", 403);

  const rel = storagePath(t);
  // Finishing twice (a retried request) returns the same file.
  const existing = await db.mediaAsset.findUnique({ where: { id: t.id } });
  if (existing) {
    if (existing.workspaceId !== actor.workspaceId) throw new UploadError("This upload belongs to someone else.", 403);
    await uploadFinished(rel);
    return existing;
  }

  // Not there yet: the upload's hold stays, since the link may still be used until it expires.
  const size = await objectSize(rel);
  if (size === null) throw new UploadError("The file didn't reach storage. Upload it again.", 409);
  const discard = async (message: string, status: number) => {
    // When storage can't delete it right now, the upload's cleanup job does, once the ticket expires.
    await removeObject(rel).catch(() => undefined);
    return new UploadError(message, status);
  };
  if (size !== t.size) throw await discard("The file changed during upload. Upload it again.", 409);

  // Don't trust the browser's word for the type: check the file's own first bytes.
  const head = await readObjectStart(rel, SNIFF_BYTES);
  const mime = sniffMime(head);
  const rule = mime ? ALLOWED_MIME[mime] : undefined;
  if (!mime || !rule || rule.kind !== ALLOWED_MIME[t.mime]?.kind) throw await discard("This file isn't a supported image or video. Use JPG, PNG, WebP, GIF, MP4 or MOV.", 415);
  const dims = rule.kind === "image" ? imageSize(head) : null;

  try {
    const asset = await db.mediaAsset.create({
      data: {
        id: t.id,
        workspaceId: actor.workspaceId,
        storagePath: rel,
        fileName: input.fileName.slice(0, 200) || `upload.${rule.ext}`,
        mimeType: mime,
        sizeBytes: size,
        width: dims?.width ?? dimension(input.width),
        height: dims?.height ?? dimension(input.height),
        durationSeconds: rule.kind === "video" ? dimension(input.duration) : null,
        folder: (input.folder || "General").slice(0, 60),
        tags: toJson((input.tags ?? []).map((x) => String(x).trim()).filter(Boolean).slice(0, 20)),
        sha256: t.sha,
        createdById: actor.userId,
      },
    });
    await uploadFinished(rel);
    return asset;
  } catch (err) {
    // Two finishes at once: the other one created it.
    const again = await db.mediaAsset.findUnique({ where: { id: t.id } });
    if (again) {
      await uploadFinished(rel);
      return again;
    }
    throw err;
  }
}
