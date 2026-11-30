import "server-only";
import { z } from "zod";

// Pasted keys often carry stray whitespace or quotes, which the APIs reject as invalid.
const apiKey = z
  .string()
  .transform((v) => v.trim().replace(/^["']|["']$/g, ""))
  .optional();

const schema = z.object({
  APP_ENV: z.enum(["local", "staging", "production"]).default("local"),
  APP_URL: z.string().url().default("http://localhost:3000"),
  DATABASE_URL: z.string().min(1),
  ENCRYPTION_KEY: z.string().min(1, "ENCRYPTION_KEY is required (32 bytes, base64)"),
  CRON_SECRET: z.string().optional(),
  /** Sentry project DSN. Unset = errors go to the server log only (see instrumentation.ts). */
  SENTRY_DSN: z.string().url().optional(),
  /** Comma-separated emails allowed into the internal /admin dashboard (verified accounts only). */
  SUPERADMIN_EMAILS: z.string().default(""),
  ANTHROPIC_API_KEY: apiKey,
  AI_MODEL: z.string().default("claude-opus-5-5"),
  // Which AI provider writes drafts. Unset = the first with a key: Anthropic, xAI (Grok), Groq; else offline templates.
  AI_PROVIDER: z.enum(["anthropic", "xai", "groq"]).optional(),
  XAI_API_KEY: apiKey,
  XAI_MODEL: z.string().default("grok-4.7"),
  GROQ_API_KEY: apiKey,
  // Must support strict JSON schema output on Groq.
  GROQ_MODEL: z.string().default("openai/gpt-oss-120b"),
  AI_MONTHLY_CREDITS_OVERRIDE: z.coerce.number().optional(),
  RESEND_API_KEY: apiKey,
  EMAIL_FROM: z.string().default("RF Media <no-reply@example.com>"),
  META_APP_ID: z.string().optional(),
  META_APP_SECRET: z.string().optional(),
  /**
   * Instagram uses Unified login: the Meta app ID and secret above, plus the ID of the app's Instagram
   * configuration (App Dashboard > Facebook Login for Business > Configurations).
   */
  INSTAGRAM_CONFIG_ID: z.string().regex(/^\d+$/, "INSTAGRAM_CONFIG_ID is the configuration's numeric ID").optional(),
  INSTAGRAM_API_VERSION: z.string().regex(/^v\d+\.\d+$/).default("v27.0"),
  /**
   * Instagram account IDs (comma list) to try when Meta doesn't list the account a sign-in shared. This
   * happens when the Meta app and the Instagram account belong to the same business portfolio (your
   * own account while testing). Only IDs the connection's token can actually read are added.
   */
  INSTAGRAM_FALLBACK_ACCOUNT_IDS: z.string().default(""),
  /**
   * Facebook Pages with Facebook Login for Business: the ID of a configuration that issues *user*
   * access tokens with the Page permissions. Unset = Facebook Pages can't be connected (unless
   * FACEBOOK_LOGIN=classic).
   */
  FACEBOOK_CONFIG_ID: z.string().regex(/^\d+$/, "FACEBOOK_CONFIG_ID is the configuration's numeric ID").optional(),
  /**
   * Which Facebook Login product the Meta app uses for Pages: business (the default when unset: Facebook
   * Login for Business, which needs FACEBOOK_CONFIG_ID) or classic (the classic Facebook Login product:
   * the Page permissions are requested by scope, and FACEBOOK_CONFIG_ID isn't used).
   */
  FACEBOOK_LOGIN: z.enum(["business", "classic"]).optional(),
  LINKEDIN_CLIENT_ID: z.string().optional(),
  LINKEDIN_CLIENT_SECRET: z.string().optional(),
  /** LinkedIn developer products approved for the app: share (self-serve), member_analytics, community. */
  LINKEDIN_PRODUCTS: z.string().default("share"),
  LINKEDIN_API_VERSION: z.string().regex(/^\d{6}$/).default("202610"),
  FEATURE_PUBLISHING_PLATFORMS: z.string().default(""),
  RAZORPAY_KEY_ID: z.string().optional(),
  RAZORPAY_KEY_SECRET: z.string().optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().optional(),
  // vercel-blob = a private Vercel Blob store connected to the project (free on the Hobby plan);
  // s3 = any S3-compatible bucket; none = uploads disabled (staging only, before storage is set up).
  STORAGE_DRIVER: z.enum(["local", "s3", "vercel-blob", "none"]).default("local"),
  /** Vercel Blob: added when a store is connected to the Vercel project (the SDK signs in with OIDC). */
  BLOB_STORE_ID: z.string().optional(),
  /** Vercel Blob outside Vercel (local development, Docker): the store's read-write token. */
  BLOB_READ_WRITE_TOKEN: z.string().optional(),
  /** Most file storage one workspace may use, in MB. 0 = no limit. Unset: 500 (lib/storage-quota). */
  STORAGE_WORKSPACE_LIMIT_MB: z.coerce.number().int().min(0).optional(),
  /**
   * Most file storage all the workspaces one person owns may use together, in MB, so creating more
   * workspaces doesn't give anyone more of the store. 0 = no limit. Unset: 500 with vercel-blob,
   * otherwise no limit.
   */
  STORAGE_OWNER_LIMIT_MB: z.coerce.number().int().min(0).optional(),
  /**
   * Most file storage all workspaces together may use, in MB. 0 = no limit. Unset: 900 with
   * vercel-blob (a Hobby store holds 1 GB, and Vercel pauses it past that), otherwise no limit.
   */
  STORAGE_TOTAL_LIMIT_MB: z.coerce.number().int().min(0).optional(),
  /**
   * Most uploads all workspaces together may start in 30 days; one person may start a fifth of them.
   * 0 = no limit. Unset: 1500 with vercel-blob (a Hobby store takes 2,000 uploads a month, and Vercel
   * pauses it past that; the rest is room for the copies made for Instagram and Facebook), otherwise
   * no limit.
   */
  STORAGE_MONTHLY_UPLOADS: z.coerce.number().int().min(0).optional(),
  S3_BUCKET: z.string().optional(),
  S3_REGION: z.string().default("auto"),
  S3_ENDPOINT: z.string().url().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  S3_FORCE_PATH_STYLE: z.enum(["true", "false"]).default("false").transform((v) => v === "true"),
});

/**
 * Hosted environments must not run with local-development settings. Skipped during `next build`
 * (NEXT_PHASE), which may run without runtime secrets; enforced when the server starts (instrumentation.ts).
 */
export function deploymentProblems(e: z.infer<typeof schema>): string[] {
  if (e.APP_ENV === "local") return [];
  const problems: string[] = [];
  if (!/^postgres(ql)?:\/\//.test(e.DATABASE_URL)) problems.push("DATABASE_URL must point to PostgreSQL (SQLite is for local development only).");
  if (!e.APP_URL.startsWith("https://")) problems.push("APP_URL must use https://.");
  if (!e.CRON_SECRET || e.CRON_SECRET.length < 24) problems.push("CRON_SECRET must be set (24+ random characters).");
  if (Buffer.from(e.ENCRYPTION_KEY, "base64").length !== 32) problems.push("ENCRYPTION_KEY must be 32 random bytes, base64 encoded.");
  if (e.STORAGE_DRIVER === "local") problems.push("STORAGE_DRIVER must be vercel-blob or s3 (or none on staging) — server disks are wiped on redeploy.");
  if (e.STORAGE_DRIVER === "none" && e.APP_ENV === "production") problems.push("Production needs file storage: set STORAGE_DRIVER=vercel-blob or s3.");
  if (e.STORAGE_DRIVER === "s3" && (!e.S3_BUCKET || !e.S3_ACCESS_KEY_ID || !e.S3_SECRET_ACCESS_KEY)) problems.push("S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY are required for s3 storage.");
  if (e.STORAGE_DRIVER === "vercel-blob" && !e.BLOB_STORE_ID && !e.BLOB_READ_WRITE_TOKEN) {
    problems.push("STORAGE_DRIVER=vercel-blob needs a Blob store connected to the Vercel project (it adds BLOB_STORE_ID), or BLOB_READ_WRITE_TOKEN outside Vercel.");
  }
  return problems;
}

// Empty strings from .env files are treated as "not set".
const raw = Object.fromEntries(
  Object.entries(process.env).map(([k, v]) => [k, v === "" ? undefined : v]),
);

export const env = schema.parse(raw);

if (process.env.NEXT_PHASE !== "phase-production-build") {
  const problems = deploymentProblems(env);
  if (problems.length) throw new Error(`Invalid ${env.APP_ENV} configuration:\n- ${problems.join("\n- ")}`);
}

export const isProduction = env.APP_ENV === "production";
/** Demo data, simulated connections and simulated checkout are only allowed outside production. */
export const demoAllowed = !isProduction;
export const isLocal = env.APP_ENV === "local";
/**
 * Simulated checkout (any plan, free) is for local development only: on hosted staging anyone who signs
 * up could give themselves a paid plan.
 */
export const simulatedBillingAllowed = isLocal;
