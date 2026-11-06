-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN "automationMode" TEXT NOT NULL DEFAULT 'approval',
ADD COLUMN "automaticConsentAt" TIMESTAMP(3),
ADD COLUMN "automaticConsentById" TEXT,
ADD COLUMN "publishingPausedAt" TIMESTAMP(3),
ADD COLUMN "publishingPausedById" TEXT;

-- AlterTable
ALTER TABLE "ContentPlan" ADD COLUMN "autoContinue" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "continuedFromId" TEXT,
ADD COLUMN "nextPlanId" TEXT,
ADD COLUMN "autoContinueNote" TEXT;
