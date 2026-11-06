-- CreateTable
CREATE TABLE "AccountReport" (
    "id" TEXT NOT NULL,
    "workspaceId" TEXT NOT NULL,
    "socialAccountId" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "reportJson" TEXT NOT NULL,
    "method" TEXT NOT NULL DEFAULT 'ai',
    "provider" TEXT NOT NULL DEFAULT '',
    "model" TEXT NOT NULL DEFAULT '',
    "isDemo" BOOLEAN NOT NULL DEFAULT false,
    "generatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AccountReport_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "AccountReport_workspaceId_socialAccountId_generatedAt_idx" ON "AccountReport"("workspaceId", "socialAccountId", "generatedAt");

-- AddForeignKey
ALTER TABLE "AccountReport" ADD CONSTRAINT "AccountReport_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "AccountReport" ADD CONSTRAINT "AccountReport_socialAccountId_fkey" FOREIGN KEY ("socialAccountId") REFERENCES "SocialAccount"("id") ON DELETE CASCADE ON UPDATE CASCADE;
