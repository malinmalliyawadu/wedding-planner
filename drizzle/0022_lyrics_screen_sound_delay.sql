ALTER TABLE "dj_floor" ADD COLUMN "screen_delay_ms" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "dj_floor" ADD COLUMN "screen_beat_test" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "dj_floor" ADD CONSTRAINT "dj_floor_screen_delay_range" CHECK ("dj_floor"."screen_delay_ms" between -500 and 2500);