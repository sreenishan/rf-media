-- Demo accounts and their sample data are no longer part of RF Media. Delete any that are left: their
-- imported posts, metrics and audits go with the accounts; posts written for them are kept without an account.
DELETE FROM "PlatformPost" WHERE "source" = 'demo';
DELETE FROM "AccountMetricDaily" WHERE "source" = 'demo';
DELETE FROM "AuditReport" WHERE "source" = 'demo';
DELETE FROM "SocialAccount" WHERE "isDemo" = true;
