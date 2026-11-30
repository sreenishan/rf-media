"use client";

import * as React from "react";
import Link from "next/link";
import * as Sentry from "@sentry/nextjs";
import { AlertTriangle, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";

/**
 * What people see when a page fails unexpectedly: a plain explanation, a way to try again, and a way
 * back. The error's digest is shown so support can find the matching server log.
 */
export function ErrorView({ error, reset, homeHref = "/app" }: { error: Error & { digest?: string }; reset: () => void; homeHref?: string }) {
  React.useEffect(() => {
    console.error("[page error]", error.digest ?? "", error.message);
    // Reported to error tracking when it's on (SENTRY_DSN); otherwise this does nothing.
    Sentry.captureException(error);
  }, [error]);
  return (
    <div role="alert" className="mx-auto flex max-w-md flex-col items-center px-4 py-16 text-center">
      <div className="mb-4 grid size-12 place-items-center rounded-2xl bg-danger-soft text-danger">
        <AlertTriangle className="size-6" />
      </div>
      <h1 className="text-lg font-semibold tracking-tight">This page couldn&apos;t load</h1>
      <p className="mt-2 text-sm text-muted">
        Something went wrong on our side. Your posts and settings are safe. Try again, and if it keeps happening, tell support what you were doing.
      </p>
      {error.digest && <p className="mt-2 font-mono text-xs text-muted">Reference: {error.digest}</p>}
      <div className="mt-6 flex flex-wrap justify-center gap-2">
        <Button onClick={() => reset()}>
          <RotateCcw /> Try again
        </Button>
        <Link href={homeHref} className="inline-flex items-center rounded-xl px-4 py-2 text-sm font-medium text-primary hover:underline">
          Go to dashboard
        </Link>
      </div>
    </div>
  );
}
