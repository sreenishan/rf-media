import { z } from "zod";
import { ROLES } from "@/lib/permissions";
import { FORMATS, PLATFORM_IDS } from "@/lib/platforms";
import { CONTENT_STATUSES } from "@/lib/content";
import { canonicalTimeZone } from "@/lib/time";

export const email = z.string().trim().toLowerCase().email("Enter a valid email address").max(254);
export const password = z
  .string()
  .min(10, "Use at least 10 characters")
  .max(128)
  .regex(/[A-Za-z]/, "Include at least one letter")
  .regex(/[0-9]/, "Include at least one number");

export const signUpSchema = z.object({
  name: z.string().trim().min(2, "Enter your name").max(80),
  email,
  password,
  acceptTerms: z.literal(true, { errorMap: () => ({ message: "Please accept the terms to continue" }) }),
});
export const signInSchema = z.object({ email, password: z.string().min(1, "Enter your password"), next: z.string().optional() });
export const forgotSchema = z.object({ email });
export const resetSchema = z.object({ token: z.string().min(10), password });

const list = z.array(z.string().trim().min(1).max(120)).max(30);
const optionalUrl = z
  .string()
  .trim()
  .max(300)
  .refine((v) => v === "" || /^https?:\/\/\S+\.\S+/.test(v), "Enter a full URL starting with https://")
  .default("");

/**
 * A time zone as someone picked or typed it, stored under its canonical IANA name (canonicalTimeZone):
 * spaces trimmed and old names such as Asia/Calcutta replaced. Abbreviations ("EST", "BST") and offsets
 * ("GMT+5:30") are refused, since they ignore daylight saving or mean another country; a name Intl can't
 * read would break every page and background run that shows a time for the workspace.
 */
export const timeZoneSchema = z
  .string()
  .max(64)
  .transform((value, ctx) => {
    const zone = canonicalTimeZone(value);
    if (!zone) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "Choose a time zone from the list, such as Asia/Kolkata" });
      return z.NEVER;
    }
    return zone;
  });

export const workspaceSchema = z.object({
  name: z.string().trim().min(2, "Enter a workspace name").max(80),
  category: z.string().trim().min(1, "Choose a category").max(80),
  website: optionalUrl,
  timezone: timeZoneSchema.default("Asia/Kolkata"),
});

export const brandSchema = z.object({
  businessName: z.string().trim().min(1, "Enter your business name").max(120),
  category: z.string().trim().max(80).default(""),
  website: optionalUrl,
  location: z.string().trim().max(120).default(""),
  audienceDescription: z.string().trim().max(1000).default(""),
  goals: z.array(z.string()).max(6).default([]),
  tone: z.string().trim().min(1).max(40).default("friendly"),
  languages: z.array(z.string()).min(1, "Choose at least one language").max(5),
  productsServices: list.default([]),
  differentiators: z.string().trim().max(1000).default(""),
  offers: z.string().trim().max(1000).default(""),
  ctaPreferences: list.default([]),
  avoidTerms: list.default([]),
  complianceNotes: z.string().trim().max(1000).default(""),
  brandColors: z.array(z.string().regex(/^#[0-9a-fA-F]{6}$/)).max(6).default([]),
});
export type BrandInput = z.infer<typeof brandSchema>;

export const platformSchema = z.enum(PLATFORM_IDS);
export const formatSchema = z.enum(FORMATS);
export const statusSchema = z.enum(CONTENT_STATUSES);
export const roleSchema = z.enum(ROLES);

export const generateSchema = z.object({
  platform: platformSchema,
  socialAccountId: z.string().uuid().optional().nullable(),
  format: formatSchema,
  goal: z.string().min(1).max(40),
  pillarId: z.string().uuid().optional().nullable(),
  topic: z.string().trim().min(3, "Describe the topic in a few words").max(500),
  tone: z.string().min(1).max(40),
  language: z.string().min(1).max(40),
  length: z.enum(["short", "medium", "long"]).default("medium"),
  cta: z.string().trim().max(200).default(""),
  include: z.string().trim().max(300).default(""),
  exclude: z.string().trim().max(300).default(""),
  /** A content plan's "Notes for the AI": themes and facts for the whole plan, used where they fit a post. */
  notes: z.string().trim().max(1000).optional(),
  /** Material to repurpose (blog post, video script, newsletter); its facts count as given. */
  source: z.string().trim().max(12000).optional(),
  /** Partial regeneration: only regenerate these fields. */
  fields: z.array(z.enum(["hook", "caption", "script", "cta", "hashtags", "altText"])).optional(),
});
export type GenerateInput = z.infer<typeof generateSchema>;

export const contentSchema = z.object({
  id: z.string().uuid().optional(),
  socialAccountId: z.string().uuid().nullable().optional(),
  campaignId: z.string().uuid().nullable().optional(),
  contentPillarId: z.string().uuid().nullable().optional(),
  title: z.string().trim().max(200).default(""),
  goal: z.string().max(40).default("engagement"),
  format: formatSchema.default("post"),
  hook: z.string().max(500).default(""),
  caption: z.string().max(65000).default(""),
  script: z.string().max(20000).default(""),
  cta: z.string().max(500).default(""),
  hashtags: z.array(z.string().trim().regex(/^#?[\p{L}\p{M}\p{N}_]+$/u, "Hashtags can only contain letters, numbers and _").max(100)).max(60).default([]),
  altText: z.string().max(1500).default(""),
  mediaAssetIds: z.array(z.string().uuid()).max(20).default([]),
  aiAssisted: z.boolean().default(false),
  reviewFlags: z.array(z.string().max(300)).max(20).default([]),
  status: z.enum(["idea", "draft"]).optional(),
});
export type ContentInput = z.infer<typeof contentSchema>;

export const scheduleSchema = z.object({
  id: z.string().uuid(),
  scheduledAt: z.coerce.date(),
});
