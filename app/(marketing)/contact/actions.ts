"use server";

import { headers } from "next/headers";
import { z } from "zod";
import { sendEmail } from "@/lib/mailer";
import { rateLimit } from "@/lib/rate-limit";
import { fail, type ActionResult } from "@/lib/action";
import { BRAND } from "@/lib/brand";

const contactSchema = z.object({
  name: z.string().trim().min(2, "Enter your name").max(80),
  email: z.string().trim().toLowerCase().email("Enter a valid email address").max(254),
  topic: z.enum(["sales", "support", "billing", "privacy", "other"]),
  message: z.string().trim().min(10, "Tell us a little more (at least 10 characters)").max(4000),
  // Honeypot: real users leave this empty.
  company: z.string().max(0).optional().default(""),
});

export async function submitContact(input: unknown): Promise<ActionResult> {
  const parsed = contactSchema.safeParse(input);
  if (!parsed.success) return fail("Please check the highlighted fields.", parsed.error.flatten().fieldErrors);
  const ip = ((await headers()).get("x-forwarded-for")?.split(",")[0] ?? "local").trim();
  if (!(await rateLimit(`contact:${ip}`, 5, 3600))) return fail("Too many messages. Please try again later.");
  const { name, email, topic, message } = parsed.data;
  try {
    await sendEmail(
      BRAND.supportEmail,
      `[Contact · ${topic}] ${name}`,
      `From: ${name} <${email}>\nTopic: ${topic}\n\n${message}`,
    );
  } catch (err) {
    console.error("[contact] failed to send", err);
    return fail(`We couldn't send your message. Please email ${BRAND.supportEmail} directly.`);
  }
  return { ok: true };
}
