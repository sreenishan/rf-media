import "server-only";
import { randomUUID } from "node:crypto";
import { db } from "@/lib/db";
import { stringList, toJson } from "@/lib/json";
import { putObjectAt, uploadPath, uploadsEnabled } from "@/lib/media";
import { reserveUpload, uploadFinished } from "@/lib/storage-quota";
import { renderSlideJpeg } from "@/lib/design/server-render";
import { renderVideoMp4 } from "@/lib/design/server-video";
import { altTextFor, brandMarkFrom, fileBase } from "@/lib/design/slides";
import type { BrandMark, Design } from "@/lib/design/types";

/** The badge, name, handle and website shown on designs, as in the Photo and Video makers. */
export async function workspaceBrandMark(workspaceId: string): Promise<BrandMark> {
  const [ws, brand, accounts] = await Promise.all([
    db.workspace.findUniqueOrThrow({ where: { id: workspaceId }, select: { name: true } }),
    db.brandProfile.findUnique({ where: { workspaceId } }),
    db.socialAccount.findMany({ where: { workspaceId, connectionStatus: "connected", isDemo: false }, orderBy: { createdAt: "asc" } }),
  ]);
  const handle = (accounts.find((a) => a.platform === "instagram") ?? accounts[0])?.username ?? "";
  return brandMarkFrom({ businessName: brand?.businessName ?? "", workspaceName: ws.name, website: brand?.website ?? "", colors: stringList(brand?.brandColors), handle });
}

/**
 * Draws every slide of a design on the server and saves them to the workspace's media library (the
 * "Designs" folder), counted against its storage like any upload. Returns the new asset IDs, in order.
 */
export async function saveDesignPhotos(workspaceId: string, userId: string, design: Design): Promise<{ ids: string[]; altText: string }> {
  if (!uploadsEnabled) throw new Error("File storage isn't set up, so photos can't be saved.");
  const base = fileBase(design);
  const ids: string[] = [];
  for (let i = 0; i < design.slides.length; i++) {
    const jpg = renderSlideJpeg(design, i);
    const id = randomUUID();
    const rel = uploadPath(workspaceId, id, "jpg");
    const full = await reserveUpload({ workspaceId, userId, storagePath: rel, sizeBytes: jpg.length, deleteUnfinishedAt: new Date(Date.now() + 3600_000) });
    if (full) throw new Error(full);
    const storagePath = await putObjectAt(rel, jpg, "image/jpeg");
    const suffix = design.slides.length > 1 ? `-${i + 1}` : "";
    const { width, height } = { width: 1080, height: design.size === "story" ? 1920 : 1350 };
    await db.mediaAsset.create({
      data: { id, workspaceId, storagePath, fileName: `${base}${suffix}.jpg`, mimeType: "image/jpeg", sizeBytes: jpg.length, width, height, folder: "Designs", tags: toJson(["auto"]), createdById: userId },
    });
    await uploadFinished(storagePath);
    ids.push(id);
  }
  return { ids, altText: altTextFor(design) };
}

/** Makes a design's video on the server and saves it to the media library, like saveDesignPhotos. */
export async function saveDesignVideo(workspaceId: string, userId: string, design: Design, secondsPerScene: number): Promise<{ id: string; altText: string; seconds: number }> {
  if (!uploadsEnabled) throw new Error("File storage isn't set up, so videos can't be saved.");
  const video = await renderVideoMp4(design, secondsPerScene);
  const id = randomUUID();
  const rel = uploadPath(workspaceId, id, "mp4");
  const full = await reserveUpload({ workspaceId, userId, storagePath: rel, sizeBytes: video.mp4.length, deleteUnfinishedAt: new Date(Date.now() + 3600_000) });
  if (full) throw new Error(full);
  const storagePath = await putObjectAt(rel, video.mp4, "video/mp4");
  await db.mediaAsset.create({
    data: {
      id, workspaceId, storagePath, fileName: `${fileBase(design)}.mp4`, mimeType: "video/mp4", sizeBytes: video.mp4.length,
      width: video.width, height: video.height, durationSeconds: video.seconds, folder: "Designs", tags: toJson(["auto"]), createdById: userId,
    },
  });
  await uploadFinished(storagePath);
  return { id, altText: altTextFor(design), seconds: video.seconds };
}
