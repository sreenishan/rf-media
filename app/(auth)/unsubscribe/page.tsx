import { MailX, CheckCircle2, XCircle } from "lucide-react";
import { redirect } from "next/navigation";
import { db } from "@/lib/db";
import { verifySignedValue } from "@/lib/crypto";
import { UNSUBSCRIBE_PURPOSE } from "@/lib/digest/send";
import { Button, ButtonLink } from "@/components/ui/button";

export const metadata = { title: "Email preferences" };

async function findMember(m: string | undefined, t: string | undefined) {
  if (!m || !t || m.length > 64 || t.length > 64) return null;
  if (!verifySignedValue(UNSUBSCRIBE_PURPOSE, m, t)) return null;
  return db.workspaceMember.findUnique({ where: { id: m }, include: { workspace: { select: { name: true } } } });
}

async function unsubscribe(formData: FormData) {
  "use server";
  const m = String(formData.get("m") ?? "");
  const t = String(formData.get("t") ?? "");
  const member = await findMember(m, t);
  if (!member) redirect("/unsubscribe");
  await db.workspaceMember.update({ where: { id: member.id }, data: { weeklyDigest: false } });
  redirect(`/unsubscribe?m=${encodeURIComponent(m)}&t=${encodeURIComponent(t)}&done=1`);
}

/**
 * One-click-from-email opt-out. It asks for a button press rather than acting on page load, so
 * link scanners in mail systems can't unsubscribe people by opening the link.
 */
export default async function UnsubscribePage({ searchParams }: { searchParams: Promise<{ m?: string; t?: string; done?: string }> }) {
  const { m, t, done } = await searchParams;
  const member = await findMember(m, t);

  if (!member) {
    return (
      <Shell icon={<XCircle className="size-5" />} tone="danger" title="This link didn't work">
        The unsubscribe link is incomplete or invalid. You can turn off the weekly summary in Settings → Profile after signing in.
        <ButtonLink href="/app/settings?tab=profile" size="lg" className="mt-6 w-full">
          Open settings
        </ButtonLink>
      </Shell>
    );
  }

  if (done || !member.weeklyDigest) {
    return (
      <Shell icon={<CheckCircle2 className="size-5" />} tone="success" title="You're unsubscribed">
        You won't get the weekly summary for {member.workspace.name} any more. You can turn it back on in Settings → Profile.
        <ButtonLink href="/app/settings?tab=profile" variant="secondary" size="lg" className="mt-6 w-full">
          Open settings
        </ButtonLink>
      </Shell>
    );
  }

  return (
    <Shell icon={<MailX className="size-5" />} tone="primary" title="Stop the weekly summary?">
      You&apos;ll stop getting the Monday email for {member.workspace.name}. Other emails, such as password resets and invitations, aren&apos;t affected.
      <form action={unsubscribe} className="mt-6">
        <input type="hidden" name="m" value={m} />
        <input type="hidden" name="t" value={t} />
        <Button type="submit" size="lg" className="w-full">
          Unsubscribe
        </Button>
      </form>
    </Shell>
  );
}

function Shell({ icon, tone, title, children }: { icon: React.ReactNode; tone: "danger" | "success" | "primary"; title: string; children: React.ReactNode }) {
  const toneCls = { danger: "bg-danger-soft text-danger", success: "bg-success-soft text-success", primary: "bg-primary-soft text-primary" }[tone];
  return (
    <div className="text-center">
      <div className={`mx-auto mb-4 flex size-11 items-center justify-center rounded-xl ${toneCls}`}>{icon}</div>
      <h1 className="text-xl font-semibold">{title}</h1>
      <div className="mx-auto mt-2 max-w-sm text-sm text-pretty text-muted">{children}</div>
    </div>
  );
}
