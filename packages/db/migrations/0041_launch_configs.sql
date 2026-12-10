CREATE TABLE "launch_configs" (
	"config" text PRIMARY KEY NOT NULL,
	"venue" text NOT NULL,
	"quote_mint" text NOT NULL,
	"options" text NOT NULL,
	"graduation_target" numeric(40, 0) NOT NULL,
	"created_signature" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "launch_configs" ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE UNIQUE INDEX "launch_configs_key" ON "launch_configs" USING btree ("venue","quote_mint","options","graduation_target");