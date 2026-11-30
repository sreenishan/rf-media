import * as Sentry from "@sentry/nextjs";

/**
 * Runs once when the server starts: turns on error tracking when SENTRY_DSN is set, and fails fast on
 * invalid configuration instead of on the first request.
 *
 * Error tracking (Sentry) is off until SENTRY_DSN is set. It reports unhandled server errors and every
 * console.error line, which is how background work (the scheduler, syncs, publishing) reports a failure
 * it has caught. No performance tracing, no request bodies, cookies or IP addresses are sent.
 */
export async function register() {
  if (process.env.SENTRY_DSN && (process.env.NEXT_RUNTIME === "nodejs" || process.env.NEXT_RUNTIME === "edge")) {
    Sentry.init({
      dsn: process.env.SENTRY_DSN,
      environment: process.env.APP_ENV ?? "local",
      tracesSampleRate: 0,
      // Nothing personal or secret leaves the app: no user details, cookies, headers, bodies, query strings,
      // AI prompts, database values or local variables.
      dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false, genAI: { inputs: false, outputs: false }, mcp: { inputs: false, outputs: false }, databaseQueryData: false, queues: false, stackFrameVariables: false },
      integrations: [Sentry.captureConsoleIntegration({ levels: ["error"] })],
    });
  }
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { env } = await import("./lib/env");
    const { resolveAiProvider, misplacedKeyWarning } = await import("./lib/ai/provider");
    console.log(`[startup] RF Media ${env.APP_ENV} · storage=${env.STORAGE_DRIVER} · ai=${resolveAiProvider(env)} · email=${env.RESEND_API_KEY ? "resend" : "outbox"} · errors=${process.env.SENTRY_DSN ? "sentry" : "log only"}`);
    const keyWarning = misplacedKeyWarning(env);
    if (keyWarning) console.error(`[startup] ${keyWarning}`);
  }
}

/** Errors thrown while rendering or handling a request. Does nothing until Sentry is turned on. */
export const onRequestError = Sentry.captureRequestError;
