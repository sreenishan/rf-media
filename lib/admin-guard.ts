import "server-only";
import { notFound } from "next/navigation";
import { db } from "@/lib/db";
import { env } from "@/lib/env";
import { getCurrentUser } from "@/lib/auth/session";
import { isSuperAdmin, parseAdminEmails } from "@/lib/admin";

/**
 * For /admin pages: returns the admin user and records the visit, or shows a plain 404 so the page's
 * existence isn't revealed to anyone else (signed out, unverified, or not on the allowlist).
 */
export async function requireSuperAdmin(path: string) {
  const user = await getCurrentUser();
  if (!isSuperAdmin(user, parseAdminEmails(env.SUPERADMIN_EMAILS))) notFound();
  await db.adminAccessLog.create({ data: { userId: user!.id, email: user!.email, path: path.slice(0, 300) } });
  return user!;
}
