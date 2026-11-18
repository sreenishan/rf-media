"use client";

import Link from "next/link";
import { useState } from "react";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { useAction } from "@/components/use-action";
import { signUp } from "../actions";

export function SignUpForm({ next }: { next?: string }) {
  const { run, pending, fieldErrors, error } = useAction(signUp, { toastError: false });
  const [accept, setAccept] = useState(false);
  return (
    <form
      className="mt-7 space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        run({ name: f.get("name"), email: f.get("email"), password: f.get("password"), acceptTerms: accept, next });
      }}
    >
      <Field label="Full name" htmlFor="name" error={fieldErrors.name}>
        <Input id="name" name="name" autoComplete="name" required autoFocus aria-invalid={!!fieldErrors.name} />
      </Field>
      <Field label="Email" htmlFor="email" error={fieldErrors.email}>
        <Input id="email" name="email" type="email" autoComplete="email" required aria-invalid={!!fieldErrors.email} />
      </Field>
      <Field label="Password" htmlFor="password" error={fieldErrors.password} hint="At least 10 characters, with a letter and a number.">
        <PasswordInput id="password" name="password" autoComplete="new-password" required aria-invalid={!!fieldErrors.password} />
      </Field>
      <label className="flex items-start gap-2.5 text-[13px] text-fg-2">
        <input
          type="checkbox"
          checked={accept}
          onChange={(e) => setAccept(e.target.checked)}
          aria-invalid={!!fieldErrors.acceptTerms}
          aria-describedby={fieldErrors.acceptTerms ? "terms-error" : undefined}
          className="mt-0.5 size-4 rounded border-border-strong accent-[var(--color-primary)]"
        />
        <span>
          I agree to the{" "}
          <Link href="/terms" className="font-medium text-primary hover:underline" target="_blank">
            Terms
          </Link>{" "}
          and{" "}
          <Link href="/privacy" className="font-medium text-primary hover:underline" target="_blank">
            Privacy Policy
          </Link>
          .
        </span>
      </label>
      {fieldErrors.acceptTerms && (
        <p id="terms-error" role="alert" className="text-xs text-danger">
          {fieldErrors.acceptTerms[0]}
        </p>
      )}
      {error && !Object.keys(fieldErrors).length && (
        <p role="alert" className="flex items-start gap-2.5 rounded-2xl border border-danger/20 bg-danger-soft px-3 py-2 text-sm text-danger">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      )}
      <Button type="submit" className="w-full" size="lg" loading={pending}>
        Create account
      </Button>
    </form>
  );
}
