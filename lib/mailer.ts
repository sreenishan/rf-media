import "server-only";
import { db } from "@/lib/db";
import { env } from "@/lib/env";

/**
 * Sends transactional email through Resend when RESEND_API_KEY is set.
 * Otherwise the message is stored in the development outbox (/dev/outbox).
 */
export async function sendEmail(to: string, subject: string, text: string) {
  if (env.RESEND_API_KEY) {
    const res = await fetch("https://api.resend.com/emails", {
      method: "POST",
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, "Content-Type": "application/json" },
      body: JSON.stringify({ from: env.EMAIL_FROM, to, subject, text }),
    });
    if (!res.ok) {
      // Resend explains rejections (e.g. unverified sending domain) in the body; log it for the operator.
      const detail = await res.text().catch(() => "");
      console.error("[email] Resend error", res.status, detail.slice(0, 300));
      throw new Error(`Email provider error (${res.status})`);
    }
    await db.emailOutbox.create({ data: { to, subject, text: "[sent via provider]", sentVia: "resend" } });
    return;
  }
  await db.emailOutbox.create({ data: { to, subject, text } });
}

export const appUrl = (path: string) => new URL(path, env.APP_URL).toString();
