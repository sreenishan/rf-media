import { describe, expect, it } from "vitest";
import { db, searchText } from "@/lib/db";
import { deploymentProblems } from "@/lib/env";

const base = {
  APP_ENV: "staging" as const,
  APP_URL: "https://staging.example.com",
  DATABASE_URL: "postgresql://u:p@host:5432/db",
  ENCRYPTION_KEY: Buffer.alloc(32, 1).toString("base64"),
  CRON_SECRET: "x".repeat(32),
  AI_MODEL: "claude-opus-5-5",
  XAI_MODEL: "grok-4.7",
  GROQ_MODEL: "openai/gpt-oss-120b",
  EMAIL_FROM: "x",
  LINKEDIN_PRODUCTS: "share",
  LINKEDIN_API_VERSION: "202610",
  INSTAGRAM_API_VERSION: "v27.0",
  INSTAGRAM_FALLBACK_ACCOUNT_IDS: "",
  FEATURE_PUBLISHING_PLATFORMS: "",
  STORAGE_DRIVER: "s3" as const,
  S3_BUCKET: "b",
  S3_REGION: "auto",
  S3_ACCESS_KEY_ID: "k",
  S3_SECRET_ACCESS_KEY: "s",
  S3_FORCE_PATH_STYLE: false,
  SUPERADMIN_EMAILS: "",
};

describe("deployment configuration checks", () => {
  it("accepts a correct hosted configuration and ignores local", () => {
    expect(deploymentProblems(base)).toEqual([]);
    expect(deploymentProblems({ ...base, APP_ENV: "local", DATABASE_URL: "file:./dev.db", STORAGE_DRIVER: "local" })).toEqual([]);
  });

  it("rejects local-only settings in staging/production", () => {
    const problems = deploymentProblems({ ...base, APP_ENV: "production", DATABASE_URL: "file:./dev.db", APP_URL: "http://x.com", CRON_SECRET: undefined, STORAGE_DRIVER: "local", ENCRYPTION_KEY: "short" });
    expect(problems.join(" ")).toMatch(/PostgreSQL/);
    expect(problems.join(" ")).toMatch(/https/);
    expect(problems.join(" ")).toMatch(/CRON_SECRET/);
    expect(problems.join(" ")).toMatch(/STORAGE_DRIVER/);
    expect(problems.join(" ")).toMatch(/ENCRYPTION_KEY/);
    expect(deploymentProblems({ ...base, S3_BUCKET: undefined })).toHaveLength(1);
  });

  it("accepts a Vercel Blob store connected to the project, or its token outside Vercel", () => {
    const blob = { ...base, STORAGE_DRIVER: "vercel-blob" as const, S3_BUCKET: undefined, S3_ACCESS_KEY_ID: undefined, S3_SECRET_ACCESS_KEY: undefined };
    expect(deploymentProblems({ ...blob, BLOB_STORE_ID: "store_abc123" })).toEqual([]);
    expect(deploymentProblems({ ...blob, BLOB_READ_WRITE_TOKEN: "vercel_blob_rw_abc123_x" })).toEqual([]);
    expect(deploymentProblems({ ...blob, APP_ENV: "production" }).join(" ")).toMatch(/needs a Blob store connected to the Vercel project/);
    expect(deploymentProblems({ ...base, STORAGE_DRIVER: "local" }).join(" ")).toMatch(/must be vercel-blob or s3/);
  });

  it("allows running without file storage on staging only", () => {
    expect(deploymentProblems({ ...base, STORAGE_DRIVER: "none" })).toEqual([]);
    expect(deploymentProblems({ ...base, APP_ENV: "production", STORAGE_DRIVER: "none" }).join(" ")).toMatch(/Production needs file storage/);
  });
});

describe("search", () => {
  it("is case-insensitive on both SQLite and PostgreSQL", async () => {
    const user = await db.user.create({ data: { email: `s${Date.now()}@example.test`, name: "S", passwordHash: "x" } });
    const ws = await db.workspace.create({ data: { name: "Search WS", ownerUserId: user.id } });
    await db.contentItem.create({ data: { workspaceId: ws.id, createdById: user.id, title: "Weekend Brunch Launch" } });
    const found = await db.contentItem.findMany({ where: { workspaceId: ws.id, title: searchText("brunch") } });
    expect(found).toHaveLength(1);
  });
});
