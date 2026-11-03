import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { getWorkspaceContext } from "@/lib/workspace";
import { Logo } from "@/components/logo";
import { Button, ButtonLink } from "@/components/ui/button";
import { signOut } from "@/app/(auth)/actions";
import { OnboardingWizard } from "./wizard";

export const metadata = { title: "Set up your workspace" };

export default async function OnboardingPage({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  const user = await getCurrentUser();
  if (!user) redirect("/sign-in");
  const { new: creatingAnother } = await searchParams;
  const ctx = await getWorkspaceContext();
  if (ctx?.workspace.onboardingCompletedAt && !creatingAnother) redirect("/app");
  const resume = ctx && !creatingAnother && !ctx.workspace.onboardingCompletedAt ? ctx.workspace.id : null;
  return (
    <div className="min-h-dvh">
      <header className="flex h-16 items-center justify-between gap-3 border-b border-border bg-surface px-4 sm:px-8">
        {/* With no workspace yet, /app redirects straight back here, so point the logo home. */}
        <Logo href={ctx ? "/app" : "/"} className="shrink-0" />
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <span className="min-w-0 truncate text-sm text-muted">
            <span className="hidden sm:inline">Signed in as </span>
            {user.email}
          </span>
          {creatingAnother ? (
            // Not "Cancel": step 1 creates the workspace, so leaving later keeps it.
            <ButtonLink href="/app" variant="ghost" size="sm" className="shrink-0">
              Back to app
            </ButtonLink>
          ) : (
            <form action={signOut} className="shrink-0">
              <Button type="submit" variant="ghost" size="sm">
                Sign out
              </Button>
            </form>
          )}
        </div>
      </header>
      <main className="mx-auto max-w-2xl px-4 py-10 sm:py-14">
        <OnboardingWizard userName={user.name.split(" ")[0] ?? user.name} resumeWorkspaceId={resume} mode={creatingAnother ? "new" : "first"} />
      </main>
    </div>
  );
}
