/** Runs once when the server starts: fail fast on invalid configuration instead of on the first request. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { env } = await import("./lib/env");
    const { resolveAiProvider, misplacedKeyWarning } = await import("./lib/ai/provider");
    console.log(`[startup] RF Media ${env.APP_ENV} · storage=${env.STORAGE_DRIVER} · ai=${resolveAiProvider(env)} · email=${env.RESEND_API_KEY ? "resend" : "outbox"}`);
    const keyWarning = misplacedKeyWarning(env);
    if (keyWarning) console.error(`[startup] ${keyWarning}`);
  }
}
