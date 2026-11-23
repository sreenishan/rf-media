-- An account's own time zone is now optional: without one, it follows its workspace's zone (postZone in lib/time.ts).
-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_SocialAccount" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "workspaceId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "platformAccountId" TEXT NOT NULL,
    "username" TEXT NOT NULL,
    "displayName" TEXT NOT NULL,
    "profileImageUrl" TEXT,
    "accountType" TEXT NOT NULL DEFAULT 'business',
    "connectionStatus" TEXT NOT NULL DEFAULT 'connected',
    "isDemo" BOOLEAN NOT NULL DEFAULT false,
    "grantedScopes" TEXT NOT NULL DEFAULT '[]',
    "encryptedAccessToken" TEXT,
    "encryptedRefreshToken" TEXT,
    "tokenExpiresAt" DATETIME,
    "timezone" TEXT,
    "lastSyncAt" DATETIME,
    "lastError" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "SocialAccount_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES "Workspace" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_SocialAccount" ("accountType", "connectionStatus", "createdAt", "displayName", "encryptedAccessToken", "encryptedRefreshToken", "grantedScopes", "id", "isDemo", "lastError", "lastSyncAt", "platform", "platformAccountId", "profileImageUrl", "timezone", "tokenExpiresAt", "updatedAt", "username", "workspaceId") SELECT "accountType", "connectionStatus", "createdAt", "displayName", "encryptedAccessToken", "encryptedRefreshToken", "grantedScopes", "id", "isDemo", "lastError", "lastSyncAt", "platform", "platformAccountId", "profileImageUrl", "timezone", "tokenExpiresAt", "updatedAt", "username", "workspaceId" FROM "SocialAccount";
DROP TABLE "SocialAccount";
ALTER TABLE "new_SocialAccount" RENAME TO "SocialAccount";
CREATE INDEX "SocialAccount_workspaceId_connectionStatus_idx" ON "SocialAccount"("workspaceId", "connectionStatus");
CREATE UNIQUE INDEX "SocialAccount_workspaceId_platform_platformAccountId_key" ON "SocialAccount"("workspaceId", "platform", "platformAccountId");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- India's zone has two names (Chrome and Node report the old one): keep the current one.
UPDATE "Workspace" SET "timezone" = 'Asia/Kolkata' WHERE "timezone" = 'Asia/Calcutta';
UPDATE "SocialAccount" SET "timezone" = 'Asia/Kolkata' WHERE "timezone" = 'Asia/Calcutta';

-- Accounts that copied their workspace's zone are set to follow it in the next migration
-- (20261124090000_accounts_follow_workspace_zone), shipped in a later deploy: the deployment still
-- serving while this one builds requires every account to have a zone, so none may be cleared yet.
