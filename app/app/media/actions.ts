"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/lib/db";
import { workspaceAction, UserError } from "@/lib/action";
import { enqueueCleanup, removeFiles, storedFiles } from "@/lib/media-cleanup";
import { stringList, toJson } from "@/lib/json";
import { logAudit } from "@/lib/activity";

export const updateAsset = workspaceAction(
  "media.manage",
  z.object({ id: z.string().uuid(), folder: z.string().trim().min(1).max(60), tags: z.array(z.string().trim().min(1).max(40)).max(20) }),
  async ({ id, folder, tags }, ctx) => {
    const res = await db.mediaAsset.updateMany({ where: { id, workspaceId: ctx.workspace.id }, data: { folder, tags: toJson(tags) } });
    if (!res.count) throw new UserError("Asset not found.");
    revalidatePath("/app/media");
    return { ok: true, message: "Saved." };
  },
);

export const deleteAsset = workspaceAction("media.manage", z.object({ id: z.string().uuid() }), async ({ id }, ctx) => {
  const asset = await db.mediaAsset.findFirst({ where: { id, workspaceId: ctx.workspace.id } });
  if (!asset) throw new UserError("Asset not found.");
  const usedBy = await db.contentItem.findMany({
    where: { workspaceId: ctx.workspace.id, mediaAssetIds: { contains: id }, status: { in: ["scheduled", "publishing"] } },
    select: { id: true },
  });
  if (usedBy.length) throw new UserError(`This file is used by ${usedBy.length} scheduled post${usedBy.length > 1 ? "s" : ""}. Remove it from those posts first.`);
  // Detach from drafts so they don't reference a missing file.
  const drafts = await db.contentItem.findMany({ where: { workspaceId: ctx.workspace.id, mediaAssetIds: { contains: id } }, select: { id: true, mediaAssetIds: true } });
  for (const d of drafts) await db.contentItem.update({ where: { id: d.id }, data: { mediaAssetIds: toJson(stringList(d.mediaAssetIds).filter((x) => x !== id)) } });
  await db.mediaAsset.delete({ where: { id } });
  // The file and the JPEG copies made for Instagram and Facebook. Any that storage won't delete right
  // now are left to a background job that keeps trying, so they never linger unseen in storage.
  const { failed, notTried } = await removeFiles(storedFiles(asset));
  const left = [...failed, ...notTried];
  if (left.length) await enqueueCleanup(`media-cleanup:${id}`, { paths: left }, { workspaceId: ctx.workspace.id });
  await logAudit(ctx.workspace.id, ctx.user.id, "media.deleted", "media_asset", id, { fileName: asset.fileName });
  revalidatePath("/app/media");
  return { ok: true, message: "File deleted." };
});
