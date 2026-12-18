import { pickLyrics, parseLyricsRecords, type Lyrics, type LyricsRecord, type WantedSong } from "./lyrics";
import { songKey, stripVersionTags } from "./songs";

/**
 * The lyrics catalogue behind the lyrics screen: LRCLIB (lrclib.net),
 * a free, keyless, community-written catalogue of synced lyrics. Good
 * on anything that charted, patchy on small New Zealand releases, so a
 * missing song is normal and the screen shows the song instead.
 *
 * This is the only file that knows which catalogue it is, as
 * `song-search.ts` is for songs. The screen's browser never calls it:
 * `/wall/screen/lyrics` does, behind the sign-in.
 *
 * Musixmatch is the licensed alternative and is a paid commercial API;
 * Apple Music's lyrics, which djay itself shows, are not offered to
 * programs at all.
 */

const BASE = "https://lrclib.net/api";

/**
 * Give up well before the song is over. A lookup starts when a deck
 * loads, a minute or more before the song comes on, so this is generous.
 */
const TIMEOUT_MS = 6000;

/**
 * LRCLIB asks clients to say who they are. A generic name: what the
 * wedding is called is nobody's business but the couple's.
 */
const USER_AGENT = "dj-lyrics-screen/1.0";

/**
 * Answers per process: a night replays some songs (the first dance, the
 * last), and the screen asks again whenever it reconnects. A missing
 * song is cached too - it will not have been written down by the end of
 * the night either. Bounded like `song-search.ts`.
 */
const CACHE_TTL_MS = 12 * 60 * 60 * 1000;
const CACHE_MAX_ENTRIES = 400;
const cache = new Map<string, { at: number; lyrics: Lyrics }>();

export class LyricsUnavailable extends Error {}

async function ask(path: string, params: Record<string, string>): Promise<LyricsRecord[]> {
  const url = new URL(`${BASE}/${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  let response: Response;
  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Accept: "application/json", "User-Agent": USER_AGENT },
      cache: "no-store",
    });
  } catch (error) {
    throw new LyricsUnavailable("lyrics catalogue unreachable", { cause: error });
  }
  // `get` answers 404 for "no such recording", which is an answer.
  if (response.status === 404) return [];
  if (!response.ok) throw new LyricsUnavailable(`lyrics catalogue answered ${response.status}`);
  return parseLyricsRecords(await response.json().catch(() => null));
}

/**
 * Lyrics for the song on a deck. Throws `LyricsUnavailable` when the
 * catalogue cannot be reached, so the screen can try again rather than
 * remember the song as having none.
 *
 * Asked the cheapest way first: `get` by title, artist and length, which
 * LRCLIB matches within two seconds. Failing synced lyrics there, a
 * search by the title without its version tags ("(Radio Edit)" is
 * djay's spelling, rarely the catalogue's), then by both as free text.
 * Every answer goes through `pickLyrics`, so a search cannot hand back
 * somebody else's song.
 */
export async function findLyrics(want: WantedSong): Promise<Lyrics> {
  const key = `${songKey(want.title, want.artist)}|${want.durationS === null ? "" : Math.round(want.durationS)}`;
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.lyrics;

  const seen: LyricsRecord[] = [];
  const attempts: Array<() => Promise<LyricsRecord[]>> = [];
  if (want.artist && want.durationS !== null) {
    attempts.push(() =>
      ask("get", { track_name: want.title, artist_name: want.artist!, duration: String(Math.round(want.durationS!)) }),
    );
  }
  const bare = stripVersionTags(want.title);
  attempts.push(() => ask("search", { track_name: bare, ...(want.artist ? { artist_name: want.artist } : {}) }));
  attempts.push(() => ask("search", { q: [bare, want.artist].filter(Boolean).join(" ") }));

  let lyrics: Lyrics = { kind: "missing" };
  for (const attempt of attempts) {
    seen.push(...(await attempt()));
    lyrics = pickLyrics(seen, want);
    if (lyrics.kind === "synced") break;
  }

  if (cache.size >= CACHE_MAX_ENTRIES) {
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: now, lyrics });
  return lyrics;
}
