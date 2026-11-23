import { Fragment } from "react";
import Link from "next/link";
import { Download, ScrollText, ShieldCheck } from "lucide-react";
import { db } from "@/lib/db";
import { requireWorkspace } from "@/lib/workspace";
import { ROLE_LABELS, type Role } from "@/lib/permissions";
import { formatDateTime, cn } from "@/lib/utils";
import { PageHeader, EmptyState, Table, Th, Td } from "@/components/ui/misc";
import { Card, CardHeader, CardBody } from "@/components/ui/card";
import { ButtonLink } from "@/components/ui/button";
import { ThemeSwitcher } from "@/components/theme";
import { WebhooksPanel, type EndpointView } from "./webhooks";
import { MAX_ENDPOINTS } from "@/lib/webhooks";
import { stringList } from "@/lib/json";
import { WorkspaceForm, ProfileForm, PasswordForm, DeleteWorkspace, DigestToggle, ReportBrandingForm } from "./client";
import { getEntitlements } from "@/lib/billing/entitlements";

export const metadata = { title: "Settings" };

// `short` is the phone label, so all four tabs fit in a 390px viewport.
const TABS: { key: "workspace" | "profile" | "integrations" | "data" | "audit"; label: string; short: string }[] = [
  { key: "workspace", label: "Workspace", short: "Workspace" },
  { key: "profile", label: "Profile", short: "Profile" },
  { key: "integrations", label: "Integrations", short: "Integrations" },
  { key: "data", label: "Data & privacy", short: "Privacy" },
  { key: "audit", label: "Audit log", short: "Audit log" },
];

// Plain-language labels for the audit codes the app writes. The raw code is still shown beneath for traceability.
const AUDIT_LABELS: Record<string, string> = {
  "workspace.created": "Created the workspace",
  "workspace.updated": "Updated workspace settings",
  "workspace.approval_setting": "Changed the approval setting",
  "automation.mode_automatic": "Turned on fully automatic mode",
  "automation.mode_approval": "Switched automation to approval mode",
  "automation.publishing_paused": "Paused publishing",
  "automation.publishing_resumed": "Resumed publishing",
  "automation.stopped_all": "Stopped all scheduled publishing",
  "content_plan.created": "Created a content plan",
  "content_plan.continued": "Planned the next period automatically",
  "content_plan.auto_continue_on": "Turned on auto-continue for a plan",
  "content_plan.auto_continue_off": "Turned off auto-continue for a plan",
  "content_plan.scheduled": "Scheduled a content plan",
  "content_plan.deleted": "Deleted a content plan",
  "account_report.created": "Ran an AI account report",
  "workspace.exported": "Exported workspace data",
  "brand_profile.updated": "Updated the brand profile",
  "audit.run": "Ran an account audit",
  "content.approved": "Approved a post",
  "content.deleted": "Deleted a post",
  "social_account.connected": "Connected an account",
  "social_account.disconnected": "Disconnected an account",
  "social_account.timezone_changed": "Changed an account's time zone",
  "member.invited": "Invited a teammate",
  "member.invite_revoked": "Revoked an invitation",
  "member.joined": "Joined the workspace",
  "member.role_changed": "Changed a member's role",
  "member.removed": "Removed a member",
  "billing.checkout_started": "Started checkout",
  "billing.plan_change_requested": "Requested a plan change",
  "billing.simulated_checkout": "Changed plan (simulated, no payment)",
  "billing.cancel_requested": "Requested plan cancellation",
  "billing.resumed": "Resumed the plan",
  "campaign.created": "Created a campaign",
  "campaign.updated": "Updated a campaign",
  "lead.created": "Added a lead",
  "lead.updated": "Updated a lead",
  "lead.deleted": "Deleted a lead",
  "leads.exported": "Exported leads",
  "tracked_link.created": "Created a tracked link",
  "tracked_link.deleted": "Deleted a tracked link",
  "media.deleted": "Deleted a media file",
};

/** Fallback for unknown or dynamic codes, e.g. "billing.subscription.charged" → "Billing · subscription charged". */
function auditLabel(action: string) {
  const known = AUDIT_LABELS[action];
  if (known) return known;
  const text = action
    .split(".")
    .map((part) => part.replace(/_/g, " "))
    .join(" · ");
  return text.charAt(0).toUpperCase() + text.slice(1);
}

export default async function SettingsPage({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const ctx = await requireWorkspace("view");
  const { tab: raw } = await searchParams;
  const isAdmin = ctx.can("workspace.manage");
  const visible = TABS.filter((t) => isAdmin || (t.key !== "audit" && t.key !== "workspace" && t.key !== "integrations"));
  const tab = visible.find((t) => t.key === raw)?.key ?? visible[0]!.key;
  const membership = await db.workspaceMember.findUnique({ where: { workspaceId_userId: { workspaceId: ctx.workspace.id, userId: ctx.user.id } }, select: { weeklyDigest: true } });
  const digestEnabled = membership?.weeklyDigest ?? true;
  const canWhiteLabel = (await getEntitlements(ctx.workspace.id)).has("white_label");

  return (
    <>
      <PageHeader title="Settings" description="Workspace preferences, your profile, and how your data is handled." />
      <nav
        className="mb-6 flex gap-0.5 overflow-x-auto overflow-y-hidden shadow-[inset_0_-1px_0_var(--color-border)] scrollbar-thin sm:gap-1"
        aria-label="Settings sections"
      >
        {visible.map((t) => (
          <Link
            key={t.key}
            href={`/app/settings?tab=${t.key}`}
            aria-current={t.key === tab ? "page" : undefined}
            className={cn(
              "whitespace-nowrap border-b-2 px-2.5 py-2 text-sm font-medium transition-colors focus-visible:outline-offset-[-2px] sm:px-3",
              t.key === tab ? "border-primary text-fg" : "border-transparent text-muted hover:text-fg",
            )}
          >
            <span className="sm:hidden">{t.short}</span>
            <span className="hidden sm:inline">{t.label}</span>
          </Link>
        ))}
      </nav>

      {tab === "workspace" && (
        <Card className="max-w-2xl">
          <CardHeader
            title="Workspace"
            description="The calendar and post lists show this time zone, and posts are scheduled in it unless their account has its own zone (set on the Accounts page, for an audience somewhere else)."
          />
          <CardBody>
            <WorkspaceForm name={ctx.workspace.name} timezone={ctx.workspace.timezone} />
          </CardBody>
        </Card>
      )}

      {tab === "workspace" && (
        <Card className="mt-6 max-w-2xl">
          <CardHeader title="Report branding" description="Put your agency's name, colour and logo on this workspace's reports, for clients." />
          <CardBody>
            <ReportBrandingForm
              initial={{ name: ctx.workspace.reportBrandName, color: ctx.workspace.reportBrandColor, logoUrl: ctx.workspace.reportLogoUrl, hideCredit: ctx.workspace.reportHideCredit }}
              workspaceName={ctx.workspace.name}
              canWhiteLabel={canWhiteLabel}
            />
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
            <CardHeader title="Appearance" description="Saved on this device. System follows your phone or computer's light or dark setting." />
            <CardBody>
              <ThemeSwitcher />
            </CardBody>
          </Card>
          <Card>
            <CardHeader title="Email" description="Emails about your account, such as password resets and invitations, are always sent." />
            <CardBody>
              <DigestToggle enabled={digestEnabled} workspaceName={ctx.workspace.name} />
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

      {tab === "integrations" && <Integrations workspaceId={ctx.workspace.id} timezone={ctx.workspace.timezone} />}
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
              <Th className="hidden sm:table-cell">When</Th>
              {/* max-sm:pl-5: the hidden When cell is still :first-child on phones. */}
              <Th className="max-sm:pl-5">Who</Th>
              <Th className="max-lg:pr-5">Action</Th>
              <Th className="hidden lg:table-cell">Resource</Th>
            </tr>
          </thead>
          <tbody>
            {logs.map((l) => (
              <tr key={l.id}>
                <Td className="hidden whitespace-nowrap text-[13px] text-muted sm:table-cell">{formatDateTime(l.createdAt, timezone)}</Td>
                <Td className="max-sm:pl-5">
                  <p className="whitespace-nowrap">{l.actorUserId ? names.get(l.actorUserId) ?? "Former member" : "System"}</p>
                  <p className="text-xs whitespace-nowrap text-muted sm:hidden">{formatDateTime(l.createdAt, timezone)}</p>
                </Td>
                <Td className="max-lg:pr-5">
                  <p className="text-sm text-fg">{auditLabel(l.action)}</p>
                  <p className="font-mono text-[11px] [overflow-wrap:anywhere] text-muted">
                    {l.action.split(/(?<=[._])/).map((seg, i) => (
                      <Fragment key={i}>
                        {seg}
                        <wbr />
                      </Fragment>
                    ))}
                    <span className="lg:hidden"> · {l.resourceType}</span>
                  </p>
                </Td>
                <Td className="hidden text-xs text-muted lg:table-cell">{l.resourceType}</Td>
              </tr>
            ))}
          </tbody>
        </Table>
      )}
    </Card>
  );
}

async function Integrations({ workspaceId, timezone }: { workspaceId: string; timezone: string }) {
  const [ent, endpoints] = await Promise.all([
    getEntitlements(workspaceId),
    db.webhookEndpoint.findMany({
      where: { workspaceId },
      orderBy: { createdAt: "asc" },
      include: { deliveries: { orderBy: { createdAt: "desc" }, take: 8 } },
    }),
  ]);
  const canAdd = ent.has("leads");
  const view: EndpointView[] = endpoints.map((e) => ({
    id: e.id,
    url: e.url,
    events: stringList(e.events),
    active: e.active,
    createdAt: e.createdAt.toISOString(),
    deliveries: e.deliveries.map((d) => ({
      id: d.id,
      event: d.event,
      status: d.status,
      attempts: d.attempts,
      responseStatus: d.responseStatus,
      lastError: d.lastError,
      createdAt: d.createdAt.toISOString(),
      test: d.payload.includes('"test":true'),
    })),
  }));
  return (
    <div className="max-w-3xl space-y-6">
      <Card>
        <CardHeader
          title="CRM webhooks"
          description="Send new and updated leads to Zapier, Make or your CRM as they happen. Each delivery is signed and retried for about 1.5 hours if your receiver is down."
        />
        <CardBody>
          {!canAdd && endpoints.length === 0 ? (
            <p className="text-sm text-muted">Webhooks are part of the Agency plan, alongside Leads &amp; revenue.</p>
          ) : (
            <WebhooksPanel endpoints={view} canAdd={canAdd} atLimit={endpoints.length >= MAX_ENDPOINTS} tz={timezone} />
          )}
        </CardBody>
      </Card>
      <Card>
        <CardHeader title="Checking signatures (optional)" description="For developers. Zapier and Make work without this." />
        <CardBody className="space-y-2 text-[13px] text-fg-2">
          <p>
            Each request is a <code>POST</code> with a JSON body and these headers: <code>X-RF-Event</code>, <code>X-RF-Delivery</code> (a unique id; use it to ignore repeats) and{" "}
            <code>X-RF-Signature: t=&lt;unix time&gt;,v1=&lt;signature&gt;</code>.
          </p>
          <p>
            The signature is the hex HMAC-SHA256 of <code>t + &quot;.&quot; + raw body</code>, using the webhook&apos;s signing secret. Reject requests where it doesn&apos;t match or
            where <code>t</code> is more than 5 minutes old. Reply with any 2xx status within 10 seconds.
          </p>
        </CardBody>
      </Card>
    </div>
  );
}
