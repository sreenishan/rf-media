"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { workspaceAction, UserError } from "@/lib/action";
import { assertCan } from "@/lib/billing/entitlements";
import { logAudit, notify } from "@/lib/activity";
import { assignableRoles, ROLE_LABELS, type Role } from "@/lib/permissions";
import { randomToken, sha256 } from "@/lib/crypto";
import { sendEmail, appUrl } from "@/lib/mailer";
import { roleSchema, email as emailSchema } from "@/lib/validation";
import { rateLimit } from "@/lib/rate-limit";
import { BRAND } from "@/lib/brand";
import type { WorkspaceContext } from "@/lib/workspace";

const INVITE_DAYS = 7;

async function sendInviteEmail(ctx: WorkspaceContext, to: string, role: string, token: string) {
  await sendEmail(
    to,
    `${ctx.user.name} invited you to ${ctx.workspace.name} on ${BRAND.name}`,
    `Hi,\n\n${ctx.user.name} invited you to join the “${ctx.workspace.name}” workspace on ${BRAND.name} as ${ROLE_LABELS[role as Role]?.label ?? role}.\n\nAccept the invitation (valid for ${INVITE_DAYS} days):\n${appUrl(`/invite/${token}`)}\n\nIf you weren't expecting this, you can ignore this email.`,
  );
}

function assertCanAssign(ctx: WorkspaceContext, role: string) {
  if (!assignableRoles(ctx.role).includes(role as Role)) throw new UserError("You can't assign that role.");
}

export const inviteMember = workspaceAction("team.manage", z.object({ email: emailSchema, role: roleSchema }), async ({ email, role }, ctx) => {
  if (!ctx.user.emailVerifiedAt) throw new UserError("Verify your email address before inviting teammates.");
  assertCanAssign(ctx, role);
  const ent = await assertCan(ctx.workspace.id, { feature: "team", write: true });
  if (!(await rateLimit(`invite:${ctx.workspace.id}`, 20, 3600))) throw new UserError("Too many invitations sent. Try again later.");

  const existingUser = await db.user.findUnique({ where: { email }, select: { id: true } });
  if (existingUser) {
    const member = await db.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: ctx.workspace.id, userId: existingUser.id } } });
    if (member) throw new UserError("This person is already a member of the workspace.");
  }

  const [members, pending] = await Promise.all([
    db.workspaceMember.count({ where: { workspaceId: ctx.workspace.id, status: "active" } }),
    db.invitation.count({ where: { workspaceId: ctx.workspace.id, status: "pending", expiresAt: { gt: new Date() }, email: { not: email } } }),
  ]);
  if (members + pending >= ent.plan.limits.seats) {
    throw new UserError(`Your ${ent.plan.name} plan includes ${ent.plan.limits.seats} seats, and they're all in use or invited. Upgrade to add more.`);
  }

  const token = randomToken();
  const expiresAt = new Date(Date.now() + INVITE_DAYS * 86400_000);
  const existing = await db.invitation.findFirst({ where: { workspaceId: ctx.workspace.id, email, status: "pending" } });
  const invitation = existing
    ? await db.invitation.update({ where: { id: existing.id }, data: { role, tokenHash: sha256(token), expiresAt, invitedById: ctx.user.id } })
    : await db.invitation.create({
        data: { workspaceId: ctx.workspace.id, email, role, tokenHash: sha256(token), expiresAt, invitedById: ctx.user.id },
      });
  await sendInviteEmail(ctx, email, role, token);
  await logAudit(ctx.workspace.id, ctx.user.id, "member.invited", "invitation", invitation.id, { email, role });
  revalidatePath("/app/team");
  return { ok: true, message: `Invitation sent to ${email}` };
});

export const resendInvitation = workspaceAction("team.manage", z.object({ id: z.string().uuid() }), async ({ id }, ctx) => {
  const inv = await db.invitation.findFirst({ where: { id, workspaceId: ctx.workspace.id, status: "pending" } });
  if (!inv) throw new UserError("Invitation not found.");
  if (!(await rateLimit(`invite-resend:${id}`, 3, 3600))) throw new UserError("Please wait before resending this invitation.");
  const token = randomToken();
  await db.invitation.update({ where: { id }, data: { tokenHash: sha256(token), expiresAt: new Date(Date.now() + INVITE_DAYS * 86400_000) } });
  await sendInviteEmail(ctx, inv.email, inv.role, token);
  revalidatePath("/app/team");
  return { ok: true, message: `Invitation resent to ${inv.email}` };
});

export const revokeInvitation = workspaceAction("team.manage", z.object({ id: z.string().uuid() }), async ({ id }, ctx) => {
  const updated = await db.invitation.updateMany({ where: { id, workspaceId: ctx.workspace.id, status: "pending" }, data: { status: "revoked" } });
  if (updated.count === 0) throw new UserError("Invitation not found.");
  await logAudit(ctx.workspace.id, ctx.user.id, "member.invite_revoked", "invitation", id);
  revalidatePath("/app/team");
  return { ok: true, message: "Invitation revoked" };
});

async function loadTarget(ctx: WorkspaceContext, memberId: string) {
  const target = await db.workspaceMember.findFirst({ where: { id: memberId, workspaceId: ctx.workspace.id }, include: { user: { select: { name: true } } } });
  if (!target) throw new UserError("Member not found.");
  if (target.role === "owner") throw new UserError("The workspace owner can't be changed or removed.");
  if (target.userId === ctx.user.id) throw new UserError("You can't change your own role.");
  // Admins can only manage roles they could assign (not other admins).
  if (!assignableRoles(ctx.role).includes(target.role as Role)) throw new UserError("You don't have permission to manage this member.");
  return target;
}

export const changeMemberRole = workspaceAction("team.manage", z.object({ memberId: z.string().uuid(), role: roleSchema }), async ({ memberId, role }, ctx) => {
  const target = await loadTarget(ctx, memberId);
  assertCanAssign(ctx, role);
  await db.workspaceMember.update({ where: { id: target.id }, data: { role } });
  await logAudit(ctx.workspace.id, ctx.user.id, "member.role_changed", "member", target.id, { from: target.role, to: role });
  await notify(ctx.workspace.id, { userIds: [target.userId] }, {
    type: "team",
    title: `Your role is now ${ROLE_LABELS[role].label}`,
    body: `${ctx.user.name} changed your role in ${ctx.workspace.name}.`,
    link: "/app/team",
  });
  revalidatePath("/app/team");
  return { ok: true, message: `${target.user.name} is now ${ROLE_LABELS[role].label}` };
});

export const removeMember = workspaceAction("team.manage", z.object({ memberId: z.string().uuid() }), async ({ memberId }, ctx) => {
  const target = await loadTarget(ctx, memberId);
  await db.workspaceMember.delete({ where: { id: target.id } });
  await logAudit(ctx.workspace.id, ctx.user.id, "member.removed", "member", target.id, { userId: target.userId });
  revalidatePath("/app/team");
  return { ok: true, message: `${target.user.name} was removed from the workspace` };
});

export const setRequireApproval = workspaceAction("workspace.manage", z.object({ enabled: z.boolean() }), async ({ enabled }, ctx) => {
  // Requiring approval and fully automatic publishing contradict each other: approval wins.
  const switchMode = enabled && ctx.workspace.automationMode === "automatic";
  await db.workspace.update({ where: { id: ctx.workspace.id }, data: { requireApproval: enabled, ...(switchMode && { automationMode: "approval", automaticConsentAt: null, automaticConsentById: null }) } });
  await logAudit(ctx.workspace.id, ctx.user.id, "workspace.approval_setting", "workspace", ctx.workspace.id, { enabled, ...(switchMode && { automationMode: "approval" }) });
  revalidatePath("/app/team");
  return { ok: true, message: enabled ? "Approval is now required before scheduling" : "Approval is now optional" };
});
