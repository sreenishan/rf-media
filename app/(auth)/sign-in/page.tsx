import Link from "next/link";
import { redirect } from "next/navigation";
import { CheckCircle2 } from "lucide-react";
import { getCurrentUser } from "@/lib/auth/session";
import { Notice } from "@/components/ui/misc";
import { SignInForm } from "./form";

export const metadata = { title: "Sign in" };

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string; reset?: string }> }) {
  if (await getCurrentUser()) redirect("/app");
  const { next, reset } = await searchParams;
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Welcome back</h1>
      <p className="mt-1.5 text-sm text-muted">Sign in to your workspace.</p>
      {reset && (
        <Notice tone="success" icon={CheckCircle2} role="status" title="Password updated." className="mt-5 mb-0">
          Sign in with your new password.
        </Notice>
      )}
      <SignInForm next={next} />
      <p className="mt-6 text-center text-sm text-muted">
        New here?{" "}
        <Link href={next ? `/sign-up?next=${encodeURIComponent(next)}` : "/sign-up"} className="font-medium text-primary hover:underline">
          Create an account
        </Link>
      </p>
    </>
  );
}
