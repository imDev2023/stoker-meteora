ALTER TABLE "quote_assets" ALTER COLUMN "global_config" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "quote_assets" ADD COLUMN "launch_blocker" text;