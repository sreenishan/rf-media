-- Accounts that only copied their workspace's zone when they connected follow it from now on (their
-- zone becomes NULL, so postZone in lib/time.ts uses the workspace's, including after it changes).
-- A zone someone picked on the Accounts page (logged as social_account.timezone_changed) is kept, even
-- when it equals the workspace's.
-- Deployed separately from 20261123090000_account_timezone_optional, once code that reads a missing zone
-- is live: a deployment built before that change fails on any account without a zone.
UPDATE "SocialAccount" SET "timezone" = NULL
WHERE "timezone" = (SELECT "w"."timezone" FROM "Workspace" AS "w" WHERE "w"."id" = "SocialAccount"."workspaceId")
  AND NOT EXISTS (
    SELECT 1 FROM "AuditLog" AS "a"
    WHERE "a"."action" = 'social_account.timezone_changed' AND "a"."resourceId" = "SocialAccount"."id"
  );
