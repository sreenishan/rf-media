-- AlterTable
ALTER TABLE "PublishAttempt" ADD COLUMN "scheduledFor" TIMESTAMP(3),
ADD COLUMN "retryAt" TIMESTAMP(3),
ADD COLUMN "url" TEXT;
