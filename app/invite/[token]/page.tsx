import Link from "next/link";
import { MailX, Users } from "lucide-react";
import { db } from "@/lib/db";
import { sha256 } from "@/lib/crypto";
import { getCurrentUser } from "@/lib/auth/session";
import { ROLE_LABELS, type Role } from "@/lib/permissions";
import { Button, ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Logo } from "@/components/logo";
import { signOut } from "@/app/(auth)/actions";
import { AcceptButton } from "./accept";

export const metadata = { title: "Join workspace" };
export const dynamic = "force-dynamic";

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const [inv, user] = await Promise.all([
    db.invitation.findUnique({ where: { tokenHash: sha256(token) }, include: { workspace: { select: { name: true } } } }),
    getCurrentUser(),
  ]);
  const next = encodeURIComponent(`/invite/${token}`);

  let body: React.ReactNode;
  if (!inv || inv.status === "revoked" || inv.status === "accepted" || inv.expiresAt < new Date()) {
    const reason = !inv
      ? "This invitation link isn't valid."
      : inv.status === "revoked"
        ? "This invitation was revoked by the workspace admin."
        : inv.status === "accepted"
          ? "This invitation has already been used."
          : "This invitation has expired.";
    body = (
      <State icon={<MailX className="size-5" />} tone="danger" title="Invitation unavailable" description={`${reason} Ask the person who invited you to send a new one.`}>
        <ButtonLink href={user ? "/app" : "/sign-in"} variant="secondary" size="lg" className="w-full">
          {user ? "Go to app" : "Sign in"}
        </ButtonLink>
      </State>
    );
  } else {
    const role = ROLE_LABELS[inv.role as Role]?.label ?? inv.role;
    const title = `Join ${inv.workspace.name}`;
    if (!user) {
      body = (
        <State
          icon={<Users className="size-5" />}
          title={title}
          description={
            <>
              You've been invited as {role}. Sign in or create an account with <Email>{inv.email}</Email> to accept.
            </>
          }
        >
          <ButtonLink href={`/sign-up?next=${next}`} size="lg" className="w-full">
            Create account
          </ButtonLink>
          <ButtonLink href={`/sign-in?next=${next}`} variant="secondary" size="lg" className="w-full">
            Sign in
          </ButtonLink>
        </State>
      );
    } else if (user.email.toLowerCase() !== inv.email.toLowerCase()) {
      body = (
        <State
          icon={<MailX className="size-5" />}
          tone="warning"
          title="Different account"
          description={
            <>
              This invitation is for <Email>{inv.email}</Email>, but you're signed in as <Email>{user.email}</Email>. Sign out, then open this
              invitation link again and continue with <Email>{inv.email}</Email>.
            </>
          }
        >
          <form action={signOut}>
            <Button type="submit" size="lg" className="w-full">
              Sign out
            </Button>
          </form>
          <ButtonLink href="/app" variant="ghost" size="lg" className="w-full">
            Go to app
          </ButtonLink>
        </State>
      );
    } else {
      body = (
        <State icon={<Users className="size-5" />} title={title} description={`You've been invited to join as ${role}: ${ROLE_LABELS[inv.role as Role]?.description ?? ""}`}>
          <AcceptButton token={token} />
        </State>
      );
    }
  }

  return (
    <div className="flex min-h-dvh flex-col items-center px-4 py-8">
      <Logo />
      <main className="flex w-full flex-1 items-center justify-center">
        <Card className="w-full max-w-md p-7">{body}</Card>
      </main>
      <p className="text-xs text-muted">
        <Link href="/privacy" className="hover:underline">
          Privacy
        </Link>{" "}
        ·{" "}
        <Link href="/terms" className="hover:underline">
          Terms
        </Link>
      </p>
    </div>
  );
}

function State({
  icon,
  title,
  description,
  tone = "primary",
  children,
}: {
  icon: React.ReactNode;
  title: string;
  description: React.ReactNode;
  tone?: "primary" | "danger" | "warning";
  children: React.ReactNode;
}) {
  const toneCls = { primary: "bg-primary-soft text-primary", danger: "bg-danger-soft text-danger", warning: "bg-warning-soft text-warning" }[tone];
  return (
    <div className="text-center">
      <div className={`mx-auto mb-4 flex size-11 items-center justify-center rounded-xl ${toneCls}`}>{icon}</div>
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="mx-auto mt-2 max-w-sm text-sm text-pretty text-muted">{description}</p>
      <div className="mt-6 grid gap-2">{children}</div>
    </div>
  );
}

/** An email address inside State copy: emphasised, and allowed to break so long addresses fit at 390px. */
function Email({ children }: { children: React.ReactNode }) {
  return <span className="font-medium text-fg [overflow-wrap:anywhere]">{children}</span>;
}
