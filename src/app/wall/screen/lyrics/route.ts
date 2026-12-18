import { z } from "zod";
import { requireAdmin } from "@/lib/auth/session";
import { cleanLyrics, type Lyrics } from "@/lib/lyrics";
import { findLyrics, LyricsUnavailable } from "@/lib/lyrics-search";
import { coverAtSize, findCover } from "@/lib/song-search";
import { MAX_SONG_TEXT } from "@/lib/songs";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * The words and the cover for one song, for the lyrics screen.
 *
 * The screen asks as soon as a deck loads a song, a minute or more
 * before it comes on, so the answer is waiting when it starts. The song
 * is named by what djay says - title, artist, length - and both
 * catalogues are asked from here, never from the screen's browser, as
 * with every other catalogue in the app.
 *
 * Guarded here rather than by a layout, because a route handler renders
 * none - though nothing in the answer is the couple's.
 */
const query = z.object({
  title: z.string().trim().min(1).max(MAX_SONG_TEXT),
  artist: z.string().trim().max(MAX_SONG_TEXT).optional(),
  duration: z.coerce.number().positive().max(60 * 60).optional(),
});

/** The cover's size on the screen: a projector is wide, but the cover is a corner of it. */
const COVER_PX = 600;

export type ScreenLyricsResponse = { lyrics: Lyrics; cover: string | null };

export async function GET(request: Request) {
  await requireAdmin();

  const params = Object.fromEntries(new URL(request.url).searchParams);
  const parsed = query.safeParse({ ...params, artist: params.artist || undefined, duration: params.duration || undefined });
  if (!parsed.success) {
    return Response.json({ error: parsed.error.issues[0]?.message ?? "Bad song" }, { status: 400 });
  }
  const want = {
    title: parsed.data.title,
    artist: parsed.data.artist ?? null,
    durationS: parsed.data.duration ?? null,
  };

  const [lyrics, cover] = await Promise.all([
    findLyrics(want).catch((error: unknown) => {
      if (error instanceof LyricsUnavailable) return null;
      throw error;
    }),
    findCover(want.title, want.artist),
  ]);
  if (lyrics === null) {
    // Said as such, so the screen asks again rather than taking it as "no words".
    return Response.json({ error: "The lyrics catalogue is not answering" }, { status: 503 });
  }
  const body: ScreenLyricsResponse = { lyrics: cleanLyrics(lyrics), cover: cover ? coverAtSize(cover, COVER_PX) : null };
  return Response.json(body, { headers: { "Cache-Control": "private, max-age=3600" } });
}
