-- A Launch records its venue and the on-chain config it launched on (stoker-meteora #21, ADR 0031).
-- Every Solana coin so far launched on LaunchLab, on its Quote Asset's GlobalConfig, which `global_config` already held:
-- the column becomes `config`, the venue's own config whatever the venue, and every Solana row takes `launchlab`.
-- An EVM chain's rows keep both null. A draft is Solana's alone, so every draft takes the venue.
ALTER TABLE "launches" RENAME COLUMN "global_config" TO "config";--> statement-breakpoint
ALTER TABLE "launches" ADD COLUMN "venue" text;--> statement-breakpoint
UPDATE "launches" SET "venue" = 'launchlab' WHERE "chain" = 'solana';--> statement-breakpoint
ALTER TABLE "launches" ADD CONSTRAINT "launches_venue" CHECK ("launches"."chain" <> 'solana' or "launches"."venue" is not null);--> statement-breakpoint
ALTER TABLE "launch_drafts" RENAME COLUMN "global_config" TO "config";--> statement-breakpoint
ALTER TABLE "launch_drafts" ADD COLUMN "venue" text DEFAULT 'launchlab' NOT NULL;
