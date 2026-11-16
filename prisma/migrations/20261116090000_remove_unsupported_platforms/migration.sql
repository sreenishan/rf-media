-- YouTube, TikTok, Pinterest and X are no longer supported. Remove their connected accounts (content made for
-- them is kept, with no account; imported posts and metrics for those accounts are removed with them) and move
-- their formats to the nearest one the remaining platforms use.
DELETE FROM "SocialAccount" WHERE "platform" IN ('youtube', 'tiktok', 'pinterest', 'x');
UPDATE "ContentItem" SET "format" = 'video' WHERE "format" = 'short';
UPDATE "ContentItem" SET "format" = 'post' WHERE "format" IN ('pin', 'thread');
UPDATE "PlatformPost" SET "format" = 'video' WHERE "format" = 'short';
UPDATE "PlatformPost" SET "format" = 'post' WHERE "format" IN ('pin', 'thread');
