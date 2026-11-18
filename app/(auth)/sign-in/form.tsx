"use client";

import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Field, Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { useAction } from "@/components/use-action";
import { signIn } from "../actions";

export function SignInForm({ next }: { next?: string }) {
  const { run, pending, fieldErrors, error } = useAction(signIn, { toastError: false });
  return (
    <form
      className="mt-7 space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        run({ email: f.get("email"), password: f.get("password"), next });
      }}
    >
      <Field label="Email" htmlFor="email" error={fieldErrors.email}>
        <Input id="email" name="email" type="email" autoComplete="email" required autoFocus aria-invalid={!!fieldErrors.email} />
      </Field>
      <Field label="Password" htmlFor="password" error={fieldErrors.password}>
        <PasswordInput id="password" name="password" autoComplete="current-password" required aria-invalid={!!fieldErrors.password} />
      </Field>
      <div className="flex justify-end">
        <Link href="/forgot-password" className="text-[13px] font-medium text-primary hover:underline">
          Forgot password?
        </Link>
      </div>
      {error && (
        <p role="alert" className="flex items-start gap-2.5 rounded-2xl border border-danger/20 bg-danger-soft px-3 py-2 text-sm text-danger">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          {error}
        </p>
      )}
      <Button type="submit" className="w-full" size="lg" loading={pending}>
        Sign in
      </Button>
    </form>
  );
}
