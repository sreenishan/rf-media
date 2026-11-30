"use client";

import { useEffect } from "react";
import * as Sentry from "@sentry/nextjs";

/**
 * Last resort when the root layout itself fails: it replaces the whole document, so it can't rely on
 * the app's styles or fonts and keeps to plain inline styles.
 */
export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  // Reported to error tracking when it's on (SENTRY_DSN); otherwise this does nothing.
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);
  return (
    <html lang="en">
      <body style={{ margin: 0, minHeight: "100vh", display: "grid", placeItems: "center", fontFamily: "system-ui, -apple-system, Segoe UI, sans-serif", background: "#f8f8f7", color: "#1d1a26" }}>
        <div role="alert" style={{ maxWidth: 420, padding: 24, textAlign: "center" }}>
          <h1 style={{ fontSize: 20, margin: "0 0 8px" }}>RF Media couldn&apos;t load</h1>
          <p style={{ fontSize: 14, color: "#5f5a6e", margin: "0 0 16px" }}>Something went wrong on our side. Your posts and settings are safe. Please try again in a moment.</p>
          {error.digest && <p style={{ fontSize: 12, color: "#5f5a6e", fontFamily: "monospace" }}>Reference: {error.digest}</p>}
          <button onClick={() => reset()} style={{ marginTop: 8, padding: "10px 18px", borderRadius: 12, border: 0, background: "#6b3fd4", color: "#fff", fontSize: 14, cursor: "pointer" }}>
            Try again
          </button>
        </div>
      </body>
    </html>
  );
}
