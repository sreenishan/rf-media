import { Check, Minus, Mail, ShieldCheck } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { getEntitlements } from "@/lib/billing/entitlements";
import { assignableRoles, can, ROLES, ROLE_LABELS, type Permission, type Role } from "@/lib/permissions";
import { formatDate, relativeTime } from "@/lib/utils";
import { PageHeader, Avatar, Table, Th, Td, EmptyState } from "@/components/ui/misc";
import { Card, CardHeader, CardBody } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { UpgradeCard } from "@/components/upgrade-card";
import { InviteDialog, MemberActions, InvitationActions, ApprovalToggle } from "./client";

export const metadata = { title: "Team" };

const MATRIX_ROWS: { label: string; permission: Permission }[] = [
  { label: "Create and edit content", permission: "content.create" },
  { label: "Approve or reject content", permission: "content.approve" },
  { label: "Schedule and publish", permission: "content.publish" },
  { label: "View analytics", permission: "analytics.view" },
  { label: "Campaigns, leads and revenue", permission: "revenue.manage" },
  { label: "Create reports", permission: "reports.create" },
  { label: "Connect social accounts", permission: "accounts.manage" },
  { label: "Edit brand profile", permission: "brand.edit" },
  { label: "Manage team", permission: "team.manage" },
  { label: "Manage billing", permission: "billing.manage" },
];

export default async function TeamPage() {
  const ctx = await requireWorkspace("view");
  const wsId = ctx.workspace.id;
  const [members, invitations, ent] = await Promise.all([
    db.workspaceMember.findMany({
      where: { workspaceId: wsId },
      include: { user: { select: { name: true, email: true } } },
      orderBy: { createdAt: "asc" },
    }),
    ctx.can("team.manage")
      ? db.invitation.findMany({ where: { workspaceId: wsId, status: "pending" }, orderBy: { createdAt: "desc" } })
      : Promise.resolve([]),
    getEntitlements(wsId),
  ]);
  const canManage = ctx.can("team.manage");
  const hasTeam = ent.has("team");
  const activeInvites = invitations.filter((i) => i.expiresAt > new Date());
  const seatsUsed = members.filter((m) => m.status === "active").length + activeInvites.length;
  const assignable = assignableRoles(ctx.role);

  return (
    <>
      <PageHeader
        title="Team"
        description="Invite teammates and clients, choose what each person can do, and decide whether content needs approval."
        actions={canManage && hasTeam ? <InviteDialog roles={assignable} verified={!!ctx.user.emailVerifiedAt} /> : null}
      />
      {canManage && !hasTeam && <UpgradeCard feature="team" description="Invite teammates, approvers and clients on the Growth plan or above." />}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
        <Card className="min-w-0 lg:col-span-2">
          <CardHeader
            title="Members"
            description={
              canManage
                ? `${seatsUsed} of ${ent.plan.limits.seats} seats used (including pending invitations)`
                : `${seatsUsed} of ${ent.plan.limits.seats} seats used · Only owners and admins can invite people or change roles.`
            }
          />
          <Table>
            <thead>
              <tr>
                <Th>Member</Th>
                <Th>Role</Th>
                <Th className="hidden sm:table-cell">Joined</Th>
                <Th className="w-10" />
              </tr>
            </thead>
            <tbody>
              {members.map((m) => {
                const manageable = canManage && m.role !== "owner" && m.userId !== ctx.user.id && assignable.includes(m.role as Role);
                return (
                  <tr key={m.id}>
                    <Td>
                      <div className="flex items-center gap-3">
                        <Avatar name={m.user.name} />
                        <div className="min-w-0">
                          <p className="truncate font-medium text-fg">
                            {m.user.name}
                            {m.userId === ctx.user.id && <span className="ml-1.5 text-xs font-normal text-muted">(you)</span>}
                          </p>
                          <p className="truncate text-xs text-muted">{m.user.email}</p>
                        </div>
                      </div>
                    </Td>
                    <Td>
                      <Badge tone={m.role === "owner" ? "primary" : "neutral"}>{ROLE_LABELS[m.role as Role]?.label ?? m.role}</Badge>
                    </Td>
                    <Td className="hidden whitespace-nowrap text-xs sm:table-cell">{formatDate(m.createdAt)}</Td>
                    <Td>{manageable && <MemberActions memberId={m.id} name={m.user.name} role={m.role} roles={assignable} />}</Td>
                  </tr>
                );
              })}
            </tbody>
          </Table>
        </Card>

        <div className="space-y-6">
          <Card>
            <CardHeader
              title="Approval workflow"
              tip="When on, editors submit posts for review and an approver, admin, owner or client must approve them before they can be scheduled."
            />
            <CardBody>
              <ApprovalToggle enabled={ctx.workspace.requireApproval} canEdit={ctx.can("workspace.manage")} />
            </CardBody>
          </Card>

          {canManage && (
            <Card>
              <CardHeader title="Pending invitations" />
              {invitations.length === 0 ? (
                <EmptyState icon={Mail} title="No pending invitations" className="py-8" />
              ) : (
                <ul className="divide-y divide-border border-t border-border">
                  {invitations.map((inv) => {
                    const expired = inv.expiresAt < new Date();
                    return (
                      <li key={inv.id} className="flex items-center gap-3 px-5 py-3">
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium text-fg">{inv.email}</p>
                          <p className="text-xs text-muted">
                            {ROLE_LABELS[inv.role as Role]?.label} · {expired ? <span className="text-danger">expired</span> : `expires ${relativeTime(inv.expiresAt)}`}
                          </p>
                        </div>
                        <InvitationActions id={inv.id} email={inv.email} />
                      </li>
                    );
                  })}
                </ul>
              )}
            </Card>
          )}
        </div>
      </div>

      <Card className="mt-6">
        <CardHeader title="What each role can do" description="Roles apply to the whole workspace." action={<ShieldCheck className="size-4 text-faint" />} />
        <Table>
          <thead>
            <tr>
              <Th>Permission</Th>
              {ROLES.map((r) => (
                <Th key={r} className="text-center">
                  {ROLE_LABELS[r].label}
                </Th>
              ))}
            </tr>
          </thead>
          <tbody>
            {MATRIX_ROWS.map((row) => (
              <tr key={row.permission}>
                <Td className="whitespace-nowrap">{row.label}</Td>
                {ROLES.map((r) => (
                  <Td key={r} className="text-center">
                    {can(r, row.permission) ? (
                      <Check className="mx-auto size-4 text-success" aria-label="Allowed" />
                    ) : (
                      <Minus className="mx-auto size-4 text-faint" aria-label="Not allowed" />
                    )}
                  </Td>
                ))}
              </tr>
            ))}
          </tbody>
        </Table>
      </Card>
    </>
  );
}
