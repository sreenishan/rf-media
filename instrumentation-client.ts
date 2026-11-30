import * as Sentry from "@sentry/nextjs";

/**
 * Error tracking in the browser: on only when the server has SENTRY_DSN (next.config.ts passes it on at
 * build time; a DSN is not a secret). Reports uncaught errors and the ones the error pages show. No
 * session replay, no performance tracing, no personal data.
 */
const dsn = process.env.NEXT_PUBLIC_SENTRY_DSN;
if (dsn) {
  Sentry.init({
    dsn,
    environment: process.env.NEXT_PUBLIC_APP_ENV || "local",
    tracesSampleRate: 0,
    // Nothing personal or secret leaves the app: no user details, cookies, headers, bodies, query strings,
    // AI prompts, database values or local variables.
    dataCollection: { userInfo: false, cookies: false, httpHeaders: false, httpBodies: [], urlQueryParams: false, genAI: { inputs: false, outputs: false }, mcp: { inputs: false, outputs: false }, databaseQueryData: false, queues: false, stackFrameVariables: false },
  });
}
