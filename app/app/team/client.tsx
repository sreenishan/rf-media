"use client";

import * as React from "react";
import { AlertTriangle, MoreHorizontal, RefreshCw, UserPlus, UserMinus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogTrigger, ConfirmDialog } from "@/components/ui/dialog";
import { Field, Input, Select } from "@/components/ui/input";
import { Menu, MenuContent, MenuItem, MenuLabel, MenuSeparator, MenuTrigger } from "@/components/ui/menu";
import { Notice } from "@/components/ui/misc";
import { Switch } from "@/components/ui/tabs";
import { useAction } from "@/components/use-action";
import { ROLE_LABELS, type Role } from "@/lib/permissions";
import { inviteMember, resendInvitation, revokeInvitation, changeMemberRole, removeMember, setRequireApproval } from "./actions";

export function InviteDialog({ roles, verified }: { roles: Role[]; verified: boolean }) {
  const [open, setOpen] = React.useState(false);
  const [email, setEmail] = React.useState("");
  const [role, setRole] = React.useState<Role>(roles.includes("editor") ? "editor" : roles[0]!);
  const { run, pending, fieldErrors } = useAction(inviteMember, {
    onSuccess: () => {
      setOpen(false);
      setEmail("");
    },
  });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button>
          <UserPlus /> Invite member
        </Button>
      </DialogTrigger>
      <DialogContent
        title="Invite a teammate"
        description="They'll get an email with a link to join this workspace."
        footer={
          <>
            <Button variant="secondary" onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button loading={pending} disabled={!verified} onClick={() => run({ email, role })}>
              Send invitation
            </Button>
          </>
        }
      >
        <form
          className="space-y-4"
          onSubmit={(e) => {
            e.preventDefault();
            run({ email, role });
          }}
        >
          {!verified && (
            <Notice compact tone="warning" icon={AlertTriangle}>
              Verify your email address before inviting teammates.
            </Notice>
          )}
          <Field label="Email" htmlFor="inv-email" error={fieldErrors.email}>
            <Input id="inv-email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
          </Field>
          <Field label="Role" htmlFor="inv-role" hint={ROLE_LABELS[role].description}>
            <Select id="inv-role" value={role} onChange={(e) => setRole(e.target.value as Role)}>
              {roles.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r].label}
                </option>
              ))}
            </Select>
          </Field>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function MemberActions({ memberId, name, role, roles }: { memberId: string; name: string; role: string; roles: Role[] }) {
  const change = useAction(changeMemberRole);
  const remove = useAction(removeMember);
  const [confirmOpen, setConfirmOpen] = React.useState(false);
  return (
    <>
      <Menu>
        <MenuTrigger asChild>
          <Button variant="ghost" size="icon-sm" aria-label={`Manage ${name}`} disabled={change.pending}>
            <MoreHorizontal />
          </Button>
        </MenuTrigger>
        <MenuContent>
          <MenuLabel>Change role</MenuLabel>
          {roles.map((r) => (
            <MenuItem key={r} disabled={r === role} onSelect={() => change.run({ memberId, role: r })}>
              {ROLE_LABELS[r].label}
              {r === role && <span className="ml-auto text-xs text-muted">Current</span>}
            </MenuItem>
          ))}
          <MenuSeparator />
          <MenuItem destructive onSelect={() => setConfirmOpen(true)}>
            <UserMinus /> Remove from workspace
          </MenuItem>
        </MenuContent>
      </Menu>
      <Dialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <DialogContent
          title={`Remove ${name}?`}
          description="They'll lose access to this workspace immediately. Content they created stays."
          footer={
            <>
              <Button variant="secondary" onClick={() => setConfirmOpen(false)}>
                Cancel
              </Button>
              <Button
                variant="danger"
                loading={remove.pending}
                onClick={async () => {
                  const r = await remove.run({ memberId });
                  if (r?.ok) setConfirmOpen(false);
                }}
              >
                Remove member
              </Button>
            </>
          }
        />
      </Dialog>
    </>
  );
}

export function InvitationActions({ id, email }: { id: string; email: string }) {
  const resend = useAction(resendInvitation);
  const revoke = useAction(revokeInvitation);
  return (
    <div className="flex items-center gap-1">
      <Button variant="ghost" size="icon-sm" aria-label={`Resend invitation to ${email}`} loading={resend.pending} onClick={() => resend.run({ id })}>
        {!resend.pending && <RefreshCw />}
      </Button>
      <ConfirmDialog
        trigger={
          <Button variant="ghost" size="icon-sm" aria-label={`Revoke invitation to ${email}`}>
            <X />
          </Button>
        }
        title="Revoke this invitation?"
        description={`The link sent to ${email} will stop working.`}
        confirmLabel="Revoke"
        onConfirm={() => revoke.run({ id })}
      />
    </div>
  );
}

export function ApprovalToggle({ enabled, canEdit }: { enabled: boolean; canEdit: boolean }) {
  const [on, setOn] = React.useState(enabled);
  const { run, pending } = useAction(setRequireApproval);
  return (
    <div className="flex items-start justify-between gap-4">
      <div>
        <p className="text-sm font-medium text-fg">Require approval before scheduling</p>
        <p className="mt-1 text-[13px] text-muted">
          {on ? "Posts must be approved by an approver, admin, owner or client before they can be scheduled." : "Anyone who can publish can schedule posts directly."}
        </p>
        {!canEdit && <p className="mt-2 text-xs text-muted">Only owners and admins can change this.</p>}
      </div>
      <Switch
        checked={on}
        disabled={!canEdit || pending}
        aria-label="Require approval before scheduling"
        onCheckedChange={async (v) => {
          setOn(v);
          const r = await run({ enabled: v });
          if (!r?.ok) setOn(!v);
        }}
      />
    </div>
  );
}
