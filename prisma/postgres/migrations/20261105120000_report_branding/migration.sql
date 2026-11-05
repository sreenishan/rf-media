-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN "reportBrandName" TEXT NOT NULL DEFAULT '',
ADD COLUMN "reportBrandColor" TEXT NOT NULL DEFAULT '',
ADD COLUMN "reportLogoUrl" TEXT NOT NULL DEFAULT '',
ADD COLUMN "reportHideCredit" BOOLEAN NOT NULL DEFAULT false;
