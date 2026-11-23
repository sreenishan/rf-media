/**
 * Super-admin access (pure part). Admins are an allowlist of verified email addresses set on the
 * server (SUPERADMIN_EMAILS); there's no way to grant it from inside the app.
 */
export function parseAdminEmails(raw: string): string[] {
  return [...new Set(raw.split(/[,\s]+/).map((e) => e.trim().toLowerCase()).filter((e) => /^[^@\s]+@[^@\s]+$/.test(e)))];
}

export function isSuperAdmin(user: { email: string; emailVerifiedAt: Date | null } | null, allowlist: string[]): boolean {
  if (!user || !user.emailVerifiedAt) return false;
  return allowlist.includes(user.email.trim().toLowerCase());
}

/**
 * How often the external scheduler (cron-job.org) calls /api/jobs/run. Every 15 minutes lets the
 * database sleep between calls; on Neon's Free plan, calls every minute keep it awake around the clock
 * and use up the monthly allowance by mid-month. Every minute is fine on a paid database.
 */
export const SCHEDULER_INTERVAL_MINUTES = 15;

/** One interval plus slack for a late call: the scheduler counts as healthy, and a due job as on time, up to this. */
export const SCHEDULER_GRACE_MINUTES = 20;

/** The admin dashboard's Scheduler card. */
export function schedulerHealth(minutesSinceLastCall: number | null): "never" | "healthy" | "silent" {
  if (minutesSinceLastCall === null) return "never";
  return minutesSinceLastCall <= SCHEDULER_GRACE_MINUTES ? "healthy" : "silent";
}
