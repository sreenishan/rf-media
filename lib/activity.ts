import "server-only";
import { db } from "@/lib/db";
import { toJson } from "@/lib/json";

/** Append-only audit log of security- and business-relevant actions. Never include secrets. */
export async function logAudit(
  workspaceId: string,
  actorUserId: string | null,
  action: string,
  resourceType: string,
  resourceId?: string | null,
  metadata: Record<string, unknown> = {},
) {
  await db.auditLog.create({
    data: { workspaceId, actorUserId, action, resourceType, resourceId: resourceId ?? null, metadata: toJson(metadata) },
  });
}

type NotifyInput = { type: string; title: string; body?: string; link?: string };

/** Notify specific users, or every active member holding one of `roles`. */
export async function notify(
  workspaceId: string,
  target: { userIds?: string[]; roles?: string[] },
  input: NotifyInput,
) {
  let userIds = target.userIds ?? [];
  if (target.roles?.length) {
    const members = await db.workspaceMember.findMany({
      where: { workspaceId, status: "active", role: { in: target.roles } },
      select: { userId: true },
    });
    userIds = [...new Set([...userIds, ...members.map((m) => m.userId)])];
  }
  if (userIds.length === 0) return;
  await db.notification.createMany({
    data: userIds.map((userId) => ({
      workspaceId,
      userId,
      type: input.type,
      title: input.title,
      body: input.body ?? "",
      link: input.link ?? null,
    })),
  });
}
