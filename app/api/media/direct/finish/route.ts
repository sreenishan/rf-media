import { NextResponse } from "next/server";
import { z } from "zod";
import { getWorkspaceContext } from "@/lib/workspace";
import { finishDirectUpload, UploadError } from "@/lib/direct-upload";

export const runtime = "nodejs";

const dim = z.number().nonnegative().max(1_000_000).nullish();
const schema = z.object({
  token: z.string().max(2000),
  fileName: z.string().max(300),
  folder: z.string().max(60).optional(),
  tags: z.array(z.string().max(60)).max(20).optional(),
  width: dim,
  height: dim,
  duration: dim,
});

/** Step 3 of an upload straight from the browser to storage: check the file and add it to the library. */
export async function POST(req: Request) {
  const ctx = await getWorkspaceContext();
  if (!ctx || !ctx.can("media.manage")) return NextResponse.json({ error: "You don't have permission to upload media." }, { status: 403 });
  const parsed = schema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid upload request." }, { status: 400 });
  try {
    const asset = await finishDirectUpload({ workspaceId: ctx.workspace.id, userId: ctx.user.id }, parsed.data);
    return NextResponse.json({ asset });
  } catch (e) {
    if (e instanceof UploadError) return NextResponse.json({ error: e.message }, { status: e.status });
    throw e;
  }
}
