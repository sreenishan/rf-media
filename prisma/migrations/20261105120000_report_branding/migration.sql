-- AlterTable
ALTER TABLE "Workspace" ADD COLUMN "reportBrandName" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Workspace" ADD COLUMN "reportBrandColor" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Workspace" ADD COLUMN "reportLogoUrl" TEXT NOT NULL DEFAULT '';
ALTER TABLE "Workspace" ADD COLUMN "reportHideCredit" BOOLEAN NOT NULL DEFAULT false;
