-- Meteora is the only Solana venue (stoker-meteora #19, ADR 0031): what only a coin on LaunchLab needed leaves the schema.
--
-- A coin launched or prepared on LaunchLab cannot be reached by this code any more: it could not be traded, graduated or
-- paid for. So a database that still holds one is refused here, whole and unchanged, and is never emptied by a migration.
-- No database of this project's own ever held one but a development one, which starts again on a fresh database.
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM "launches" WHERE "venue" = 'launchlab') OR EXISTS (SELECT 1 FROM "launch_drafts" WHERE "venue" = 'launchlab') THEN
    RAISE EXCEPTION 'this database holds coins or drafts made on LaunchLab, which this code no longer reaches: keep it with the code before stoker-meteora #19, and start this code on a fresh database';
  END IF;
END $$;--> statement-breakpoint
-- A fee is a launch config's, fixed when it is made: an announced change is for the coins launched after it, and says what
-- they will pay. What was announced of LaunchLab's two rates, and the transaction that applied it, says nothing here.
DELETE FROM "fee_announcements";--> statement-breakpoint
ALTER TABLE "fee_announcements" DROP COLUMN "platform_fee_bps";--> statement-breakpoint
ALTER TABLE "fee_announcements" DROP COLUMN "creator_fee_bps";--> statement-breakpoint
ALTER TABLE "fee_announcements" DROP COLUMN "applied_signature";--> statement-breakpoint
ALTER TABLE "fee_announcements" DROP COLUMN "applied_at";--> statement-breakpoint
ALTER TABLE "fee_announcements" ADD COLUMN "curve_bps" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_announcements" ADD COLUMN "pool_bps" integer NOT NULL;--> statement-breakpoint
ALTER TABLE "fee_announcements" ADD COLUMN "in_force_at" timestamp with time zone;--> statement-breakpoint
-- The fees as last read from the chain are one row now (`fee_model`), in the read API's own words; these were LaunchLab's names.
DELETE FROM "platform_settings" WHERE "key" IN (
  'platform_fee_bps', 'creator_fee_bps', 'pool_creator_fee_bps', 'pool_creator_fee_share_bps', 'raydium_curve_fee_bps', 'raydium_pool_fee_bps',
  'raydium_pool_lp_share_bps', 'venue_fee_share_bps', 'graduation_liquidity_fee_bps', 'graduation_surplus_share_bps', 'taxed_raise_share', 'referral_bps', 'referral_paid_by'
);--> statement-breakpoint
DROP INDEX "fee_keys_checked_at_idx";--> statement-breakpoint
ALTER TABLE "fee_keys" DROP COLUMN "checked_at";--> statement-breakpoint
ALTER TABLE "launch_drafts" ALTER COLUMN "venue" DROP DEFAULT;--> statement-breakpoint
ALTER TABLE "quote_assets" RENAME COLUMN "global_config" TO "launch_config";--> statement-breakpoint
ALTER TABLE "quote_assets" RENAME CONSTRAINT "quote_assets_global_config_unique" TO "quote_assets_launch_config_unique";--> statement-breakpoint
ALTER TABLE "quote_assets" DROP COLUMN "max_share_fee_rate";
