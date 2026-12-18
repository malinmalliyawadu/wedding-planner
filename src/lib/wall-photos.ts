import { desc, eq } from "drizzle-orm";
import { db } from "@/db";
import { photos } from "@/db/schema";

/** How many of the newest photographs the marquee's screens show. */
export const WALL_PHOTO_LIMIT = 120;

export type WallPhoto = {
  id: number;
  caption: string | null;
  uploaderName: string | null;
};

/**
 * The photographs on the marquee's screens, newest first: the wall
 * (`/wall`), and the lyrics screen's photo backdrop (`/wall/screen`).
 * Hidden ones are left out, which is how hiding one takes it off both.
 * Private: both pages sit behind the sign-in and serve the images from
 * the planner's own routes.
 */
export async function getWallPhotos(): Promise<WallPhoto[]> {
  return db
    .select({ id: photos.id, caption: photos.caption, uploaderName: photos.uploaderName })
    .from(photos)
    .where(eq(photos.hidden, false))
    .orderBy(desc(photos.createdAt), desc(photos.id))
    .limit(WALL_PHOTO_LIMIT);
}
