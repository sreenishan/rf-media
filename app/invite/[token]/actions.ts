"use server";

import { cookies } from "next/headers";
import { db } from "@/lib/db";
import { getCurrentUser } from "@/lib/auth/session";
import { sha256 } from "@/lib/crypto";
import { WORKSPACE_COOKIE } from "@/lib/workspace";
import { fail, toActionError, type ActionResult } from "@/lib/action";
import { logAudit, notify } from "@/lib/activity";

export async function acceptInvitation(token: string): Promise<ActionResult> {
  try {
    const user = await getCurrentUser();
    if (!user) return fail("Please sign in to accept this invitation.");
    const inv = await db.invitation.findUnique({ where: { tokenHash: sha256(token) }, include: { workspace: { select: { name: true } } } });
    if (!inv || inv.status !== "pending") return fail("This invitation is no longer valid.");
    if (inv.expiresAt < new Date()) return fail("This invitation has expired. Ask for a new one.");
    if (inv.email.toLowerCase() !== user.email.toLowerCase()) return fail(`This invitation was sent to ${inv.email}. Sign in with that email to accept it.`);

    await db.$transaction(async (tx) => {
      const claimed = await tx.invitation.updateMany({ where: { id: inv.id, status: "pending" }, data: { status: "accepted" } });
      if (claimed.count !== 1) throw new Error("Invitation already used");
      await tx.workspaceMember.upsert({
        where: { workspaceId_userId: { workspaceId: inv.workspaceId, userId: user.id } },
        create: { workspaceId: inv.workspaceId, userId: user.id, role: inv.role },
        update: { status: "active" },
      });
      // Invitation links prove ownership of the email address.
      if (!user.emailVerifiedAt) await tx.user.update({ where: { id: user.id }, data: { emailVerifiedAt: new Date() } });
    });
    (await cookies()).set(WORKSPACE_COOKIE, inv.workspaceId, { httpOnly: true, sameSite: "lax", path: "/" });
    await logAudit(inv.workspaceId, user.id, "member.joined", "member", user.id, { role: inv.role });
    await notify(inv.workspaceId, { userIds: [inv.invitedById] }, { type: "team", title: `${user.name} joined ${inv.workspace.name}`, link: "/app/team" });
    return { ok: true };
  } catch (err) {
    return toActionError(err);
  }
}
