import Link from "next/link";
import { Download, ScrollText, ShieldCheck } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { ROLE_LABELS, type Role } from "@/lib/permissions";
import { formatDateTime, cn } from "@/lib/utils";
import { PageHeader, EmptyState, Table, Th, Td } from "@/components/ui/misc";
import { Card, CardHeader, CardBody } from "@/components/ui/card";
import { ButtonLink } from "@/components/ui/button";
import { WorkspaceForm, ProfileForm, PasswordForm, DeleteWorkspace } from "./client";

export const metadata = { title: "Settings" };

const TABS = [
  { key: "workspace", label: "Workspace" },
  { key: "profile", label: "Profile" },
  { key: "data", label: "Data & privacy" },
  { key: "audit", label: "Audit log" },
] as const;

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const ctx = await requireWorkspace("view");
  const { tab: raw } = await searchParams;
  const isAdmin = ctx.can("workspace.manage");
  const visible = TABS.filter((t) => isAdmin || (t.key !== "audit" && t.key !== "workspace"));
  const tab = visible.find((t) => t.key === raw)?.key ?? visible[0]!.key;

  return (
    <>
      <PageHeader title="Settings" description="Workspace preferences, your profile, and how your data is handled." />
      <nav className="mb-6 flex gap-1 overflow-x-auto border-b border-border" aria-label="Settings sections">
        {visible.map((t) => (
          <Link
            key={t.key}
            href={`/app/settings?tab=${t.key}`}
            aria-current={t.key === tab ? "page" : undefined}
            className={cn(
              "-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm font-medium transition-colors",
              t.key === tab ? "border-primary text-fg" : "border-transparent text-muted hover:text-fg",
            )}
          >
            {t.label}
          </Link>
        ))}
      </nav>

      {tab === "workspace" && (
        <Card className="max-w-2xl">
          <CardHeader title="Workspace" description="The timezone is used for scheduling, the calendar and best-time analysis." />
          <CardBody>
            <WorkspaceForm name={ctx.workspace.name} timezone={ctx.workspace.timezone} />
          </CardBody>
        </Card>
      )}

      {tab === "profile" && (
        <div className="max-w-2xl space-y-6">
          <Card>
            <CardHeader title="Profile" description={`Signed in as ${ctx.user.email} · ${ROLE_LABELS[ctx.role as Role]?.label}`} />
            <CardBody>
              <ProfileForm name={ctx.user.name} />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Password" description="Changing your password signs you out on other devices." />
            <CardBody>
              <PasswordForm />
            </CardBody>
          </Card>
        </div>
      )}

      {tab === "data" && (
        <div className="max-w-2xl space-y-6">
          <Card>
            <CardHeader title="How we handle your data" action={<ShieldCheck className="size-4 text-faint" />} />
            <CardBody>
              <ul className="list-disc space-y-1.5 pl-5 text-sm text-fg-2">
                <li>We never store social media passwords. Connections use official OAuth; access tokens are encrypted at rest.</li>
                <li>Disconnecting an account deletes its stored tokens.</li>
                <li>Your content isn't used to train third-party AI models.</li>
                <li>Click tracking stores only the referring site and device type — no IP addresses.</li>
              </ul>
              <Link href="/privacy" className="mt-3 inline-block text-sm font-medium text-primary hover:underline">
                Read the privacy policy
              </Link>
            </CardBody>
          </Card>
          {isAdmin && (
            <Card>
              <CardHeader title="Export workspace data" description="Download a JSON file with your brand profile, content, campaigns, leads, analytics and reports. Access tokens are never included." />
              <CardBody>
                <ButtonLink href="/app/settings/export" variant="secondary" prefetch={false}>
                  <Download /> Download export
                </ButtonLink>
              </CardBody>
            </Card>
          )}
          {ctx.can("workspace.delete") && ctx.workspace.ownerUserId === ctx.user.id && (
            <Card className="border-danger/30">
              <CardHeader title="Delete workspace" description="Permanently delete this workspace and everything in it, including connected accounts, content, analytics and leads. This can't be undone." />
              <CardBody>
                <DeleteWorkspace name={ctx.workspace.name} />
              </CardBody>
            </Card>
          )}
        </div>
      )}

      {tab === "audit" && <AuditLog workspaceId={ctx.workspace.id} timezone={ctx.workspace.timezone} />}
    </>
  );
}

async function AuditLog({ workspaceId, timezone }: { workspaceId: string; timezone: string }) {
  const logs = await db.auditLog.findMany({ where: { workspaceId }, orderBy: { createdAt: "desc" }, take: 50 });
  const actorIds = [...new Set(logs.map((l) => l.actorUserId).filter((x): x is string => !!x))];
  const actors = await db.user.findMany({ where: { id: { in: actorIds } }, select: { id: true, name: true } });
  const names = new Map(actors.map((a) => [a.id, a.name]));
  return (
    <Card>
      <CardHeader title="Audit log" description="The latest 50 security- and business-relevant actions in this workspace." />
      {logs.length === 0 ? (
        <EmptyState icon={ScrollText} title="No activity yet" />
      ) : (
        <Table>
          <thead>
            <tr>
              <Th>When</Th>
              <Th>Who</Th>
              <Th>Action</Th>
              <Th>Resource</Th>
            </tr>
          </thead>
          <tbody>
            {logs.map((l) => (
              <tr key={l.id}>
                <Td className="whitespace-nowrap text-xs">{formatDateTime(l.createdAt, timezone)}</Td>
                <Td>{l.actorUserId ? names.get(l.actorUserId) ?? "Former member" : "System"}</Td>
                <Td>
                  <code className="rounded bg-subtle px-1.5 py-0.5 text-xs">{l.action}</code>
                </Td>
                <Td className="text-xs text-muted">{l.resourceType}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}
