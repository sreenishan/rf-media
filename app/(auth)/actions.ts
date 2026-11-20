"use server";

import bcrypt from "bcryptjs";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { db } from "@/lib/db";
import { createSession, destroySession, getCurrentUser } from "@/lib/auth/session";
import { consumeToken, issueToken } from "@/lib/auth/tokens";
import { sendEmail, appUrl } from "@/lib/mailer";
import { rateLimit } from "@/lib/rate-limit";
import { signInSchema, signUpSchema, forgotSchema, resetSchema } from "@/lib/validation";
import { fail, type ActionResult } from "@/lib/action";
import { BRAND } from "@/lib/brand";
import { safeNextPath } from "@/lib/utils";

async function clientKey() {
  const h = await headers();
  return (h.get("x-forwarded-for")?.split(",")[0] ?? "local").trim();
}

let dummy: Promise<string> | null = null;
const dummyHash = () => (dummy ??= bcrypt.hash("not-a-real-password", 12));

const safeNext = safeNextPath;

async function sendVerification(userId: string, email: string, name: string) {
  const token = await issueToken(userId, "verify_email");
  await sendEmail(
    email,
    `Verify your email for ${BRAND.name}`,
    `Hi ${name},\n\nConfirm your email address to finish setting up ${BRAND.name}:\n${appUrl(`/verify-email?token=${token}`)}\n\nThis link expires in 48 hours. If you didn't sign up, you can ignore this email.`,
  );
}

export async function signUp(input: unknown): Promise<ActionResult> {
  const parsed = signUpSchema.safeParse(input);
  if (!parsed.success) return fail("Please check the highlighted fields.", parsed.error.flatten().fieldErrors);
  if (!(await rateLimit(`signup:${await clientKey()}`, 10, 3600))) return fail("Too many attempts. Please try again later.");
  const { name, email, password } = parsed.data;
  const next = typeof (input as { next?: unknown })?.next === "string" ? (input as { next: string }).next : undefined;
  const existing = await db.user.findUnique({ where: { email } });
  if (existing) return fail("An account with this email already exists.", { email: ["Already registered — try signing in"] });
  const user = await db.user.create({ data: { name, email, passwordHash: await bcrypt.hash(password, 12) } });
  await sendVerification(user.id, email, name);
  await createSession(user.id);
  redirect(next ? safeNext(next) : "/onboarding");
}

export async function signIn(input: unknown): Promise<ActionResult> {
  const parsed = signInSchema.safeParse(input);
  if (!parsed.success) return fail("Please check the highlighted fields.", parsed.error.flatten().fieldErrors);
  const { email, password, next } = parsed.data;
  // Limited per email from each address (so someone elsewhere can't lock you out by guessing), and per
  // address overall (so one machine can't try passwords across many accounts).
  const ip = await clientKey();
  if (!(await rateLimit(`signin-ip:${ip}`, 40, 900))) return fail("Too many sign-in attempts from this network. Please wait 15 minutes.");
  if (!(await rateLimit(`signin:${email}:${ip}`, 8, 900))) return fail("Too many sign-in attempts. Wait 15 minutes or reset your password.");
  const user = await db.user.findUnique({ where: { email } });
  // Compare against a dummy hash when the user doesn't exist to keep timing similar.
  const ok = await bcrypt.compare(password, user?.passwordHash ?? (await dummyHash()));
  if (!user || !ok) return fail("Email or password is incorrect.");
  await createSession(user.id);
  redirect(safeNext(next));
}

export async function signOut() {
  await destroySession();
  redirect("/sign-in");
}

export async function requestPasswordReset(input: unknown): Promise<ActionResult> {
  const parsed = forgotSchema.safeParse(input);
  if (!parsed.success) return fail("Enter a valid email address.", parsed.error.flatten().fieldErrors);
  if (!(await rateLimit(`reset:${parsed.data.email}`, 3, 3600))) return { ok: true };
  const user = await db.user.findUnique({ where: { email: parsed.data.email } });
  if (user) {
    const token = await issueToken(user.id, "reset_password");
    await sendEmail(
      user.email,
      `Reset your ${BRAND.name} password`,
      `Hi ${user.name},\n\nReset your password using this link (valid for 1 hour):\n${appUrl(`/reset-password?token=${token}`)}\n\nIf you didn't request this, you can ignore this email.`,
    );
  }
  // Same response either way, to avoid revealing which emails are registered.
  return { ok: true };
}

export async function resetPassword(input: unknown): Promise<ActionResult> {
  const parsed = resetSchema.safeParse(input);
  if (!parsed.success) return fail("Please check the highlighted fields.", parsed.error.flatten().fieldErrors);
  const userId = await consumeToken(parsed.data.token, "reset_password");
  if (!userId) return fail("This reset link is invalid or has expired. Request a new one.");
  await db.user.update({ where: { id: userId }, data: { passwordHash: await bcrypt.hash(parsed.data.password, 12) } });
  // Sign out everywhere after a password change.
  await db.session.deleteMany({ where: { userId } });
  return { ok: true, message: "Password updated. You can now sign in." };
}

export async function resendVerification(): Promise<ActionResult> {
  const user = await getCurrentUser();
  if (!user) return fail("Please sign in again.");
  if (user.emailVerifiedAt) return { ok: true, message: "Your email is already verified." };
  if (!(await rateLimit(`verify:${user.id}`, 3, 3600))) return fail("Please wait before requesting another email.");
  await sendVerification(user.id, user.email, user.name);
  return { ok: true, message: `Verification email sent to ${user.email}.` };
}

export async function verifyEmailToken(token: string): Promise<boolean> {
  const userId = await consumeToken(token, "verify_email");
  if (!userId) return false;
  await db.user.update({ where: { id: userId }, data: { emailVerifiedAt: new Date() } });
  return true;
}
