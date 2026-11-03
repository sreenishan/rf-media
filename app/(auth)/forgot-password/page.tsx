"use client";

import Link from "next/link";
import { useState } from "react";
import { MailCheck } from "lucide-react";
import { Button, ButtonLink } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { useAction } from "@/components/use-action";
import { requestPasswordReset } from "../actions";

export default function ForgotPasswordPage() {
  const [sent, setSent] = useState(false);
  // Kept so the sent state can show the address and the form can be refilled to fix a typo.
  const [email, setEmail] = useState("");
  const { run, pending, fieldErrors } = useAction(requestPasswordReset, { toastError: false, onSuccess: () => setSent(true) });
  if (sent) {
    return (
      <div className="text-center">
        <div className="mx-auto mb-4 flex size-11 items-center justify-center rounded-xl bg-primary-soft text-primary">
          <MailCheck className="size-5" />
        </div>
        <h1 className="text-xl font-semibold">Check your inbox</h1>
        <p className="mx-auto mt-2 max-w-sm text-sm text-pretty text-muted">
          If an account exists for <span className="font-medium text-fg [overflow-wrap:anywhere]">{email}</span>, we've sent a reset link. It expires in 1 hour. If it
          hasn't arrived in a few minutes, check your spam folder.
        </p>
        <div className="mt-6 grid gap-2">
          <ButtonLink href="/sign-in" variant="secondary" size="lg" className="w-full">
            Back to sign in
          </ButtonLink>
          <Button variant="link" className="mx-auto" onClick={() => setSent(false)}>
            Use a different email
          </Button>
        </div>
      </div>
    );
  }
  return (
    <>
      <h1 className="text-2xl font-semibold tracking-tight">Reset your password</h1>
      <p className="mt-1.5 text-sm text-muted">Enter your account email and we'll send you a reset link.</p>
      <form
        className="mt-7 space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          const value = new FormData(e.currentTarget).get("email");
          setEmail(typeof value === "string" ? value : "");
          run({ email: value });
        }}
      >
        <Field label="Email" htmlFor="email" error={fieldErrors.email}>
          <Input id="email" name="email" type="email" autoComplete="email" required autoFocus defaultValue={email} aria-invalid={!!fieldErrors.email} />
        </Field>
        <Button type="submit" className="w-full" size="lg" loading={pending}>
          Send reset link
        </Button>
      </form>
      <p className="mt-6 text-center text-sm">
        <Link href="/sign-in" className="font-medium text-primary hover:underline">
          Back to sign in
        </Link>
      </p>
    </>
  );
}
