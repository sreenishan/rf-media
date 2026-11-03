"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { db, searchText } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth/session";
import { getWorkspaceContext, WORKSPACE_COOKIE } from "@/lib/workspace";
import { fail, type ActionResult } from "@/lib/action";

export async function switchWorkspace(workspaceId: string): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return fail("Please sign in again.");
  const member = await db.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId, userId: user.id } } });
  if (!member || member.status !== "active") return fail("You don't have access to that workspace.");
  (await cookies()).set(WORKSPACE_COOKIE, workspaceId, { httpOnly: true, sameSite: "lax", path: "/" });
  revalidatePath("/app", "layout");
  return { ok: true };
}

export async function markNotificationsRead(ids?: string[]): Promise<ActionResult> {
  const ctx = await getWorkspaceContext();
  if (!ctx) return fail("Please sign in again.");
  await db.notification.updateMany({
    where: { userId: ctx.user.id, workspaceId: ctx.workspace.id, readAt: null, ...(ids && { id: { in: ids } }) },
    data: { readAt: new Date() },
  });
  revalidatePath("/app", "layout");
  return { ok: true };
}

export async function searchWorkspace(query: string) {
  const ctx = await getWorkspaceContext();
  if (!ctx || query.trim().length < 2) return [];
  const q = query.trim();
  const [content, campaigns, leads] = await Promise.all([
    db.contentItem.findMany({
      where: { workspaceId: ctx.workspace.id, OR: [{ title: searchText(q) }, { caption: searchText(q) }, { hook: searchText(q) }] },
      select: { id: true, title: true, hook: true, status: true },
      take: 6,
      orderBy: { updatedAt: "desc" },
    }),
    db.campaign.findMany({ where: { workspaceId: ctx.workspace.id, name: searchText(q) }, select: { id: true, name: true }, take: 3 }),
    ctx.can("revenue.manage")
      ? db.lead.findMany({ where: { workspaceId: ctx.workspace.id, name: searchText(q) }, select: { id: true, name: true }, take: 3 })
      : [],
  ]);
  return [
    ...content.map((c) => ({ type: "Content", label: c.title || c.hook || "Untitled post", href: `/app/studio/${c.id}`, meta: c.status })),
    ...campaigns.map((c) => ({ type: "Campaign", label: c.name, href: `/app/campaigns?c=${c.id}`, meta: "" })),
    ...leads.map((l) => ({ type: "Lead", label: l.name, href: `/app/leads?q=${encodeURIComponent(l.name)}`, meta: "" })),
  ];
}
