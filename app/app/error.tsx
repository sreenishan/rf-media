"use client";

import { ErrorView } from "@/components/error-view";

/** A failing app page: the sidebar and top bar stay, only the content area shows the error. */
export default function AppError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return <ErrorView error={error} reset={reset} />;
}
