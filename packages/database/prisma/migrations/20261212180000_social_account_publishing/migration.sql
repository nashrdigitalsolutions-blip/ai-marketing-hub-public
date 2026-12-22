-- Phase 2: multi-account publishing selection and token health tracking.
ALTER TABLE "social_accounts" ADD COLUMN "parent_external_id" TEXT;
ALTER TABLE "social_accounts" ADD COLUMN "publish_enabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "social_accounts" ADD COLUMN "token_checked_at" TIMESTAMP(3);
