CREATE TABLE "dj_effects" (
	"id" serial PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"requested_at" timestamp with time zone DEFAULT now() NOT NULL,
	"sent_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "dj_floor" ADD COLUMN "bridge_effects" text[] DEFAULT '{}'::text[] NOT NULL;