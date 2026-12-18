ALTER TABLE "dj_floor" ADD COLUMN "screen_beat_percent" integer DEFAULT 100 NOT NULL;--> statement-breakpoint
ALTER TABLE "dj_floor" ADD COLUMN "screen_drop_percent" integer DEFAULT 100 NOT NULL;--> statement-breakpoint
ALTER TABLE "dj_floor" ADD CONSTRAINT "dj_floor_screen_beat_range" CHECK ("dj_floor"."screen_beat_percent" between 0 and 200);--> statement-breakpoint
ALTER TABLE "dj_floor" ADD CONSTRAINT "dj_floor_screen_drop_range" CHECK ("dj_floor"."screen_drop_percent" between 0 and 200);