-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_ContentPlan" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workspaceId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "startDate" TEXT NOT NULL,
    "days" INTEGER NOT NULL,
    "postsPerDay" INTEGER NOT NULL,
    "settings" TEXT NOT NULL DEFAULT '{}',
    "autoContinue" BOOLEAN NOT NULL DEFAULT false,
    "continuedFromId" TEXT,
    "nextPlanId" TEXT,
    "autoContinueNote" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ContentPlan_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_ContentPlan" ("createdAt", "createdById", "days", "id", "name", "postsPerDay", "settings", "startDate", "workspaceId") SELECT "createdAt", "createdById", "days", "id", "name", "postsPerDay", "settings", "startDate", "workspaceId" FROM "ContentPlan";
DROP TABLE "ContentPlan";
ALTER TABLE "new_ContentPlan" RENAME TO "ContentPlan";
CREATE INDEX "ContentPlan_workspaceId_createdAt_idx" ON "ContentPlan"("workspaceId", "createdAt");
CREATE TABLE "new_Workspace" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "planId" TEXT NOT NULL DEFAULT 'trial',
    "timezone" TEXT NOT NULL DEFAULT 'Asia/Kolkata',
    "requireApproval" BOOLEAN NOT NULL DEFAULT false,
    "automationMode" TEXT NOT NULL DEFAULT 'approval',
    "automaticConsentAt" DATETIME,
    "automaticConsentById" TEXT,
    "publishingPausedAt" DATETIME,
    "publishingPausedById" TEXT,
    "onboardingCompletedAt" DATETIME,
    "reportBrandName" TEXT NOT NULL DEFAULT '',
    "reportBrandColor" TEXT NOT NULL DEFAULT '',
    "reportLogoUrl" TEXT NOT NULL DEFAULT '',
    "reportHideCredit" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
INSERT INTO "new_Workspace" ("createdAt", "id", "name", "onboardingCompletedAt", "ownerUserId", "planId", "reportBrandColor", "reportBrandName", "reportHideCredit", "reportLogoUrl", "requireApproval", "timezone", "updatedAt") SELECT "createdAt", "id", "name", "onboardingCompletedAt", "ownerUserId", "planId", "reportBrandColor", "reportBrandName", "reportHideCredit", "reportLogoUrl", "requireApproval", "timezone", "updatedAt" FROM "Workspace";
DROP TABLE "Workspace";
ALTER TABLE "new_Workspace" RENAME TO "Workspace";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

