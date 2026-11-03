/** Runs once when the server starts: fail fast on invalid configuration instead of on the first request. */
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { env } = await import("./lib/env");
    console.log(`[startup] RF Media ${env.APP_ENV} · storage=${env.STORAGE_DRIVER} · ai=${env.ANTHROPIC_API_KEY ? "anthropic" : "offline-template"}`);
  }
}
