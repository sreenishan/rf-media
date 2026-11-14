import { NextResponse } from "next/server";
import { z } from "zod";
import { getWorkspaceContext } from "@/lib/workspace";
import { assertCan } from "@/lib/billing/entitlements";
import { UserError } from "@/lib/action";
import { startDirectUpload, UploadError, VERIFY_EMAIL_TO_UPLOAD } from "@/lib/direct-upload";
import { isUploadAdmin } from "@/lib/storage-quota";

export const runtime = "nodejs";

const schema = z.object({
  fileName: z.string().max(300),
  mimeType: z.string().max(100),
  sizeBytes: z.number().int().positive(),
  sha256: z.string().max(64).nullish(),
});

/** Step 1 of an upload straight from the browser to storage (lib/direct-upload). */
export async function POST(req: Request) {
  const ctx = await getWorkspaceContext();
  if (!ctx || !ctx.can("media.manage")) return NextResponse.json({ error: "You don't have permission to upload media." }, { status: 403 });
  if (!ctx.user.emailVerifiedAt) return NextResponse.json({ error: VERIFY_EMAIL_TO_UPLOAD }, { status: 403 });
  try {
    await assertCan(ctx.workspace.id, { write: true });
  } catch (e) {
    return NextResponse.json({ error: e instanceof UserError ? e.message : "Not allowed" }, { status: 402 });
  }
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid upload request." }, { status: 400 });
  try {
    return NextResponse.json(await startDirectUpload({ workspaceId: ctx.workspace.id, userId: ctx.user.id, admin: isUploadAdmin(ctx.user) }, parsed.data));
  } catch (e) {
    if (e instanceof UploadError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
