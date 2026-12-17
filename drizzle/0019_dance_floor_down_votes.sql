ALTER TYPE "public"."dj_vote_kind" ADD VALUE 'down';--> statement-breakpoint
CREATE UNIQUE INDEX "dj_votes_household_direction" ON "dj_votes" USING btree ("item_id","household_id") WHERE "dj_votes"."kind" <> 'skip';--> statement-breakpoint
CREATE UNIQUE INDEX "dj_votes_phone_direction" ON "dj_votes" USING btree ("item_id","phone_key") WHERE "dj_votes"."kind" <> 'skip';