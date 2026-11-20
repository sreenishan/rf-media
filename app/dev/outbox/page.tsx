import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { Inbox, FlaskConical } from "lucide-react";
import { db } from "@/lib/db";
import { demoAllowed, env, isLocal } from "@/lib/env";
import { isSuperAdmin, parseAdminEmails } from "@/lib/admin";
import { getCurrentUser } from "@/lib/auth/session";
import { formatDateTime } from "@/lib/utils";
import { Card } from "@/components/ui/card";
import { EmptyState, Notice } from "@/components/ui/misc";
import { Logo } from "@/components/logo";

export const metadata = { title: "Dev outbox" };
export const dynamic = "force-dynamic";

/** Renders text with URLs as links. */
function Linkified({ text }: { text: string }) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return (
    <>
      {parts.map((p, i) =>
        /^https?:\/\//.test(p) ? (
          <a key={i} href={p} className="break-all font-medium text-primary underline underline-offset-2">
            {p}
          </a>
        ) : (
          <span key={i}>{p}</span>
        ),
      )}
    </>
  );
}

export default async function OutboxPage() {
  if (!demoAllowed) notFound();
  const user = await getCurrentUser();
  if (!user) redirect("/sign-in?next=/dev/outbox");
  // Locally, everyone sees the mail sent to their own address. On hosted staging, an address isn't
  // proof of anything (anyone can sign up as anyone), so only super-admins may open the outbox: they
  // see all recent mail and can pass a link on to a tester.
  const admin = isSuperAdmin(user, parseAdminEmails(env.SUPERADMIN_EMAILS));
  if (!isLocal && !admin) notFound();
  const emails = await db.emailOutbox.findMany({ where: isLocal ? { to: user.email } : {}, orderBy: { createdAt: "desc" }, take: isLocal ? 30 : 50 });

  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <div className="mb-6 flex items-center justify-between">
        <Logo href="/app" />
        <Link href="/app" className="text-sm font-medium text-primary hover:underline">
          Back to app
        </Link>
      </div>
      <h1 className="text-xl font-semibold tracking-tight">Development outbox</h1>
      <Notice tone="warning" icon={FlaskConical} title="Development only." className="mt-3">
        {isLocal ? (
          <>
            No email provider is configured, so emails sent to <span className="[overflow-wrap:anywhere]">{user.email}</span> are shown here instead.
          </>
        ) : (
          <>No email provider is configured, so recent emails to everyone are shown here, for super-admins only.</>
        )}{" "}
        This page is unavailable in production.
      </Notice>
      {emails.length === 0 ? (
        <Card>
          <EmptyState icon={Inbox} title="No emails yet" description="Verification, password reset and invitation emails will appear here." />
        </Card>
      ) : (
        <div className="space-y-4">
          {emails.map((e) => (
            <Card key={e.id} className="p-5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="font-medium">{e.subject}</h2>
                <p className="text-xs text-muted">{formatDateTime(e.createdAt)}</p>
              </div>
              <p className="mt-1 text-xs text-muted">To: {e.to}</p>
              <div className="mt-3 whitespace-pre-wrap rounded-lg bg-subtle p-4 text-sm leading-relaxed text-fg-2">
                <Linkified text={e.text} />
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
