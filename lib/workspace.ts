import "server-only";
import { cache } from "react";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { getCurrentUser, type CurrentUser } from "@/lib/auth/session";
import { can, type Permission } from "@/lib/permissions";

export const WORKSPACE_COOKIE = "rf_ws";

export class ForbiddenError extends Error {
  constructor(message = "You don't have permission to do that in this workspace.") {
    super(message);
  }
}

export type WorkspaceContext = {
  user: CurrentUser;
  workspace: NonNullable<Awaited<ReturnType<typeof db.workspace.findUnique>>>;
  role: string;
  memberships: { workspaceId: string; role: string; workspace: { id: string; name: string; planId: string } }[];
  can: (permission: Permission) => boolean;
};

/**
 * Resolves the signed-in user and their active workspace. Membership is always re-checked
 * against the database so a stale cookie can never grant cross-workspace access.
 * Returns null when not signed in or the user has no workspace.
 */
export const getWorkspaceContext = cache(async (): Promise<WorkspaceContext | null> => {
  const user = await getCurrentUser();
  if (!user) return null;
  const memberships = await db.workspaceMember.findMany({
    where: { userId: user.id, status: "active" },
    include: { workspace: { select: { id: true, name: true, planId: true } } },
    orderBy: { createdAt: "asc" },
  });
  if (memberships.length === 0) return null;
  const preferred = (await cookies()).get(WORKSPACE_COOKIE)?.value;
  const active = memberships.find((m) => m.workspaceId === preferred) ?? memberships[0]!;
  const workspace = await db.workspace.findUnique({ where: { id: active.workspaceId } });
  if (!workspace) return null;
  return {
    user,
    workspace,
    role: active.role,
    memberships: memberships.map((m) => ({ workspaceId: m.workspaceId, role: m.role, workspace: m.workspace })),
    can: (permission) => can(active.role, permission),
  };
});

/** For pages: redirects to sign-in / onboarding as needed. */
export async function requireWorkspace(permission?: Permission): Promise<WorkspaceContext> {
  const user = await getCurrentUser();
  if (!user) redirect("/sign-in");
  const ctx = await getWorkspaceContext();
  if (!ctx) redirect("/onboarding");
  if (permission && !ctx.can(permission)) redirect("/app?denied=1");
  return ctx;
}

/** For server actions / route handlers: throws instead of redirecting. */
export async function authorize(permission: Permission): Promise<WorkspaceContext> {
  const ctx = await getWorkspaceContext();
  if (!ctx) throw new ForbiddenError("Please sign in again.");
  if (!ctx.can(permission)) throw new ForbiddenError();
  return ctx;
}
