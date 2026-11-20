"use client";

import { ErrorView } from "@/components/error-view";

/** A failing page outside the app (sign-in, onboarding, invites, admin). */
export default function RootError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="min-h-dvh bg-bg">
      <ErrorView error={error} reset={reset} homeHref="/" />
    </main>
  );
}
