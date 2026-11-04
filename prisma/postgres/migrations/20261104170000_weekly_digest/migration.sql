-- AlterTable
ALTER TABLE "WorkspaceMember" ADD COLUMN "weeklyDigest" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "lastDigestSentAt" TIMESTAMP(3);
