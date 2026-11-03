"use client";

import Link from "next/link";
import { Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { useAction } from "@/components/use-action";
import { resetPassword } from "../actions";

function ResetForm() {
  const token = useSearchParams().get("token") ?? "";
  const router = useRouter();
  const { run, pending, fieldErrors, error } = useAction(resetPassword, {
    toastError: false,
    onSuccess: () => router.push("/sign-in?reset=1"),
  });
  if (!token) {
    return (
      <p className="mt-6 text-sm text-muted">
        This link is missing its token.{" "}
        <Link href="/forgot-password" className="font-medium text-primary hover:underline">
          Request a new link
        </Link>
        .
      </p>
    );
  }
  return (
    <form
      className="mt-7 space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        run({ token, password: new FormData(e.currentTarget).get("password") });
      }}
    >
      <Field label="New password" htmlFor="password" error={fieldErrors.password} hint="At least 10 characters, with a letter and a number.">
        <Input id="password" name="password" type="password" autoComplete="new-password" required autoFocus />
      </Field>
      {error && (
        <p role="alert" className="rounded-lg border border-danger/20 bg-danger-soft px-3 py-2 text-sm text-danger">
          {error}{" "}
          <Link href="/forgot-password" className="font-medium underline">
            Request a new link
          </Link>
        </p>
      )}
      <Button type="submit" className="w-full" size="lg" loading={pending}>
        Update password
      </Button>
    </form>
  );
}

export default function ResetPasswordPage() {
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Choose a new password</h1>
      <p className="mt-1.5 text-sm text-muted">You'll be signed out of other devices.</p>
      <Suspense>
        <ResetForm />
      </Suspense>
    </>
  );
}
