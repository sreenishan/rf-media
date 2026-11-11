import "server-only";
import { db } from "@/lib/db";
import type { WorkspaceContext } from "@/lib/workspace";
import { stringList } from "@/lib/json";
import { env } from "@/lib/env";
import { resolveAiProvider } from "@/lib/ai/provider";
import { uploadsEnabled } from "@/lib/media";
import { brandMarkFrom } from "@/lib/design/slides";
import type { BrandMark } from "@/lib/design/types";
import type { MediaItem } from "@/components/media";

export type MakerOptions = {
  workspaceId: string;
  brand: BrandMark;
  /** Connected accounts, for the handle shown on designs. */
  accounts: { id: string; platform: string; username: string; name: string }[];
  /** Images in the media library, for photo slides. */
  images: MediaItem[];
  uploadsEnabled: boolean;
  can: { save: boolean; post: boolean };
  /** True when an AI provider can write slide text. */
  aiWriter: boolean;
  /** The post the design is for (opened from a post's Media step), with how many files it already has. */
  post: { id: string; title: string; mediaCount: number } | null;
};

export async function loadMakerOptions(ctx: WorkspaceContext, postId?: string): Promise<MakerOptions> {
  const ws = ctx.workspace.id;
  const [brand, accounts, images, post] = await Promise.all([
    db.brandProfile.findUnique({ where: { workspaceId: ws } }),
    db.socialAccount.findMany({ where: { workspaceId: ws, connectionStatus: { not: "disconnected" } }, orderBy: { createdAt: "asc" } }),
    db.mediaAsset.findMany({ where: { workspaceId: ws, mimeType: { startsWith: "image/" } }, orderBy: { createdAt: "desc" }, take: 120 }),
    postId && /^[0-9a-f-]{36}$/i.test(postId) ? db.contentItem.findFirst({ where: { id: postId, workspaceId: ws }, select: { id: true, title: true, hook: true, status: true, mediaAssetIds: true } }) : null,
  ]);
  // Instagram first: designs are mostly made for it.
  const sorted = [...accounts].sort((a, b) => Number(b.platform === "instagram") - Number(a.platform === "instagram"));
  const handleAccount = sorted.find((a) => !a.isDemo && a.connectionStatus === "connected") ?? sorted[0];
  return {
    workspaceId: ws,
    brand: brandMarkFrom({
      businessName: brand?.businessName ?? "",
      workspaceName: ctx.workspace.name,
      website: brand?.website ?? "",
      colors: stringList(brand?.brandColors),
      handle: handleAccount?.username ?? "",
    }),
    accounts: sorted.map((a) => ({ id: a.id, platform: a.platform, username: a.username, name: a.displayName })),
    images: images.map((m) => ({
      id: m.id,
      fileName: m.fileName,
      mimeType: m.mimeType,
      sizeBytes: m.sizeBytes,
      width: m.width,
      height: m.height,
      durationSeconds: m.durationSeconds,
      folder: m.folder,
      tags: stringList(m.tags),
      createdAt: m.createdAt.toISOString(),
    })),
    uploadsEnabled,
    can: { save: ctx.can("media.manage"), post: ctx.can("content.create") },
    aiWriter: resolveAiProvider(env) !== "offline-template" && ctx.can("content.create"),
    post: post && !["published", "publishing"].includes(post.status) ? { id: post.id, title: post.title || post.hook || "Untitled post", mediaCount: stringList(post.mediaAssetIds).length } : null,
  };
}
