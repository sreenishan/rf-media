-- An account's own time zone is now optional: without one, it follows its workspace's zone (postZone in lib/time.ts).
ALTER TABLE "SocialAccount" ALTER COLUMN "timezone" DROP NOT NULL,
ALTER COLUMN "timezone" DROP DEFAULT;

-- India's zone has two names (Chrome and Node report the old one): keep the current one.
UPDATE "Workspace" SET "timezone" = 'Asia/Kolkata' WHERE "timezone" = 'Asia/Calcutta';
UPDATE "SocialAccount" SET "timezone" = 'Asia/Kolkata' WHERE "timezone" = 'Asia/Calcutta';

-- Accounts that copied their workspace's zone are set to follow it in the next migration
-- (20261124090000_accounts_follow_workspace_zone), shipped in a later deploy: the deployment still
-- serving while this one builds requires every account to have a zone, so none may be cleared yet.
