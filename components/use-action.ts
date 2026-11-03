"use client";

import * as React from "react";
import { toast } from "sonner";

type Result = { ok: true; message?: string; data?: unknown } | { ok: false; error: string; fieldErrors?: Record<string, string[] | undefined> };

/**
 * Runs a server action with pending state, field errors and toast feedback.
 * Redirects thrown by the action propagate normally.
 */
export function useAction<I, R extends Result>(
  action: (input: I) => Promise<R>,
  opts: { success?: string | ((r: Extract<R, { ok: true }>) => string | undefined); onSuccess?: (r: Extract<R, { ok: true }>) => void; toastError?: boolean } = {},
) {
  const [pending, startTransition] = React.useTransition();
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string[] | undefined>>({});
  const [error, setError] = React.useState<string | null>(null);

  const run = React.useCallback(
    (input: I) =>
      new Promise<R | undefined>((resolve) => {
        startTransition(async () => {
          setError(null);
          setFieldErrors({});
          const result = await action(input);
          if (!result) return resolve(result);
          if (result.ok) {
            const msg = typeof opts.success === "function" ? opts.success(result as Extract<R, { ok: true }>) : opts.success ?? result.message;
            if (msg) toast.success(msg);
            opts.onSuccess?.(result as Extract<R, { ok: true }>);
          } else {
            setError(result.error);
            setFieldErrors(result.fieldErrors ?? {});
            if (opts.toastError !== false) toast.error(result.error);
          }
          resolve(result);
        });
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [action],
  );

  return { run, pending, fieldErrors, error, setFieldErrors };
}
