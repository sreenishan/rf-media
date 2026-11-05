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
