import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth/session";
import { getWorkspaceContext } from "@/lib/workspace";
import { Logo } from "@/components/logo";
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
      <header className="flex h-16 items-center justify-between border-b border-border bg-surface px-4 sm:px-8">
        <Logo href="/app" />
        <span className="text-sm text-muted">Signed in as {user.email}</span>
      </header>
      <main className="mx-auto max-w-2xl px-4 py-10 sm:py-14">
        <OnboardingWizard userName={user.name.split(" ")[0] ?? user.name} resumeWorkspaceId={resume} />
      </main>
    </div>
  );
}
