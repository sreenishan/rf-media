import Link from "next/link";
import { MailX, Users } from "lucide-react";
import { db } from "@/lib/db";
import { sha256 } from "@/lib/crypto";
import { getCurrentUser } from "@/lib/auth/session";
import { ROLE_LABELS, type Role } from "@/lib/permissions";
import { ButtonLink } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Logo } from "@/components/logo";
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
        <ButtonLink href={user ? "/app" : "/sign-in"} variant="secondary">
          {user ? "Go to app" : "Sign in"}
        </ButtonLink>
      </State>
    );
  } else {
    const role = ROLE_LABELS[inv.role as Role]?.label ?? inv.role;
    const title = `Join ${inv.workspace.name}`;
    if (!user) {
      body = (
        <State icon={<Users className="size-5" />} title={title} description={`You've been invited as ${role}. Sign in or create an account with ${inv.email} to accept.`}>
          <ButtonLink href={`/sign-up?next=${next}`}>Create account</ButtonLink>
          <ButtonLink href={`/sign-in?next=${next}`} variant="secondary">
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
          description={`This invitation was sent to ${inv.email}, but you're signed in as ${user.email}. Sign out and sign in with the invited email.`}
        >
          <ButtonLink href="/app" variant="secondary">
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
      <p className="text-xs text-faint">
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
  description: string;
  tone?: "primary" | "danger" | "warning";
  children: React.ReactNode;
}) {
  const toneCls = { primary: "bg-primary-soft text-primary", danger: "bg-danger-soft text-danger", warning: "bg-warning-soft text-warning" }[tone];
  return (
    <div className="text-center">
      <div className={`mx-auto mb-4 flex size-11 items-center justify-center rounded-xl ${toneCls}`}>{icon}</div>
      <h1 className="text-xl font-semibold">{title}</h1>
      <p className="mt-2 text-sm text-muted">{description}</p>
      <div className="mt-6 flex flex-wrap justify-center gap-2">{children}</div>
    </div>
  );
}
