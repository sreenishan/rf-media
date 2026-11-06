-- AlterTable
ALTER TABLE "PublishAttempt" ADD COLUMN "retryAt" DATETIME;
ALTER TABLE "PublishAttempt" ADD COLUMN "scheduledFor" DATETIME;
ALTER TABLE "PublishAttempt" ADD COLUMN "url" TEXT;

