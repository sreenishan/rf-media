"use client";

import Link from "next/link";
import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { KeyRound } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Field } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { useAction } from "@/components/use-action";
import { resetPassword } from "../actions";

function ResetForm() {
  const token = useSearchParams().get("token") ?? "";
  const router = useRouter();
  const { run, pending, fieldErrors, error } = useAction(resetPassword, {
    toastError: false,
    // The sign-in page already confirms the change, so skip the success toast.
    success: () => undefined,
    onSuccess: () => router.push("/sign-in?reset=1"),
  });
  const hasFieldErrors = Object.keys(fieldErrors).length > 0;
  const incomplete = !token || !!fieldErrors.token;
  // Missing/short token, or an error without field errors (expired or used link). Password
  // problems are announced inline by Field, so the form needs no separate error box.
  const linkProblem = incomplete || (!!error && !hasFieldErrors);

  if (linkProblem) {
    return (
      <div className="text-center">
        <div className="mx-auto mb-4 flex size-11 items-center justify-center rounded-xl bg-danger-soft text-danger">
          <KeyRound className="size-5" />
        </div>
        <h1 className="text-xl font-semibold">{incomplete ? "This reset link is incomplete" : "This reset link is no longer valid"}</h1>
        <p className="mx-auto mt-2 max-w-sm text-sm text-pretty text-muted">
          {incomplete
            ? "Your email app may have cut the link short. Request a new one, or copy the full link from the email."
            : "Reset links work once and expire after 1 hour. Request a new one and open the most recent email."}
        </p>
        <div className="mt-6 grid gap-2">
          <ButtonLink href="/forgot-password" size="lg" className="w-full">
            Request a new link
          </ButtonLink>
          <Link href="/sign-in" className="mx-auto py-1 text-sm font-medium text-primary hover:underline">
            Back to sign in
          </Link>
        </div>
      </div>
    );
  }

  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Choose a new password</h1>
      <p className="mt-1.5 text-sm text-muted">You'll be signed out of other devices.</p>
      <form
        className="mt-7 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          run({ token, password: new FormData(e.currentTarget).get("password") });
        }}
      >
        <Field label="New password" htmlFor="password" error={fieldErrors.password} hint="At least 10 characters, with a letter and a number.">
          <PasswordInput id="password" name="password" autoComplete="new-password" required autoFocus aria-invalid={!!fieldErrors.password} />
        </Field>
        <Button type="submit" className="w-full" size="lg" loading={pending}>
          Update password
        </Button>
      </form>
    </>
  );
}

/** Static placeholder shown until search params are available. */
function ResetFallback() {
  return (
    <div aria-hidden>
      <div className="h-7 w-56 rounded-md bg-hover" />
      <div className="mt-2.5 h-4 w-48 rounded-md bg-hover" />
      <div className="mt-7 h-4 w-28 rounded-md bg-hover" />
      <div className="mt-2 h-9 rounded-lg bg-hover" />
      <div className="mt-4 h-11 rounded-lg bg-hover" />
    </div>
  );
}

export default function ResetPasswordPage() {
  return (
    <Suspense fallback={<ResetFallback />}>
      <ResetForm />
    </Suspense>
  );
}
