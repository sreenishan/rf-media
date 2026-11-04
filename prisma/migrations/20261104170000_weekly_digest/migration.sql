-- AlterTable
ALTER TABLE "WorkspaceMember" ADD COLUMN "weeklyDigest" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "WorkspaceMember" ADD COLUMN "lastDigestSentAt" DATETIME;
