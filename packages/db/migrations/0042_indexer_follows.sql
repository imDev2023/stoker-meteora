CREATE TABLE "followed_accounts" (
	"address" text PRIMARY KEY NOT NULL,
	"kind" text NOT NULL,
	"cursor" text,
	"polled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "followed_accounts" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE "graduations" ADD COLUMN "sender" text;--> statement-breakpoint
-- A pool whose backfill had already closed is followed from where that backfill stopped.
INSERT INTO "followed_accounts" ("address", "kind", "cursor", "polled_at") SELECT "pool", 'pool', "backfilled_until", "backfill_closed_at" FROM "graduations" WHERE "chain" = 'solana' AND "backfill_closed_at" IS NOT NULL ON CONFLICT DO NOTHING;
