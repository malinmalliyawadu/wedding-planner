import { z } from "zod";
import { rankSongs } from "./song-ranking";
import { cleanSongText, coverFor, type SongMatch } from "./songs";

/**
 * The music catalogue behind the reply card's song picker.
 *
 * Deezer's public search, because it answers the question a guest is
 * actually asking - "which song" - with tracks and how often each is
 * played, and asks for no key to do it. Discogs was the first
 * thought and was set aside: it catalogues *records*, so a search for
 * "Dancing Queen" returns thirteen hundred pressings of the single and
 * an album track that was never a single does not come up at all.
 *
 * This is the only file that knows which catalogue it is. The route
 * hands it a query and gets `SongMatch`es back; the picker and the
 * database never see the provider's shape, so swapping it is this file
 * and the parser in `songs.ts`.
 *
 * Every call goes through the server, never from the guest's browser:
 * the route checks the invitation token first, so the endpoint is not a
 * free proxy, and the results are annotated with what other households
 * have asked for, which only the server knows.
 */

export const SONG_CATALOGUE_NAME = "Deezer";

const ENDPOINT = "https://api.deezer.com/search";

/**
 * Rows offered per query. Enough that the song meant is on the list
 * when a title is shared by a dozen artists; both pickers scroll.
 */
export const SEARCH_LIMIT = 15;

/**
 * Tracks asked for per query, to order here (`rankSongs`). The
 * catalogue's own order ignores popularity, so the song everyone means
 * can arrive tenth behind covers and soundtrack versions, and one
 * song's reissues collapse into a single row. Fifty finds it in every
 * case tried; a hundred found nothing more and was slower to answer.
 */
const POOL_SIZE = 50;

/** The catalogue's `rank` runs to about a million for the most played. */
const RANK_SCALE = 1_000_000;

/** Fewer characters than this and every query is "the". */
export const MIN_QUERY_LENGTH = 2;
export const MAX_QUERY_LENGTH = 120;

/** Give up before the guest does; the picker then offers to keep it typed. */
const TIMEOUT_MS = 4000;

/**
 * Recent answers, per process. Guests at one wedding ask for the same
 * few hundred songs, and the catalogue's rate limit is shared across
 * everyone typing at once. Bounded so a scripted stream of nonsense
 * queries cannot grow it without limit.
 */
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX_ENTRIES = 500;
const cache = new Map<string, { at: number; matches: SongMatch[] }>();

export class SongSearchUnavailable extends Error {}

/**
 * A cover at another size. The catalogue's CDN takes the size from the
 * path (`.../250x250-000000-80-0-0.jpg`) and will render any square, so
 * the dance floor can show a cover across a phone screen without storing
 * a second address, and a list row need not download that one. A URL of
 * any other shape is handed back untouched.
 */
const SIZED_COVER = /^(https:\/\/[a-z0-9-]+\.dzcdn\.net\/images\/cover\/[0-9a-f]+\/)(\d+)x\2(-[^/]*)$/;

export function coverAtSize(url: string, px: number): string {
  const match = SIZED_COVER.exec(url);
  if (!match || !Number.isInteger(px) || px < 1) return url;
  return `${match[1]}${px}x${px}${match[3]}`;
}

/**
 * The shape of one hit from the catalogue's search. Only the fields the
 * picker shows are named; anything else in the payload is ignored, and a
 * hit missing one of these is dropped rather than failing the search.
 */
/**
 * A cover image's address. https only: these are shown to every guest on
 * the dance floor, so a cover is the one thing from the catalogue that
 * ends up in other people's browsers, and it should not be able to be
 * anything but an image on a secure CDN.
 */
const coverUrl = z
  .string()
  .url()
  .refine((url) => url.startsWith("https://"));

const catalogueHit = z.object({
  id: z.number().int().positive(),
  title: z.string().min(1),
  artist: z.object({ name: z.string().min(1) }),
  rank: z.number().nonnegative().optional().catch(undefined),
  album: z
    .object({
      title: z.string().optional(),
      cover_small: coverUrl.optional().catch(undefined),
      cover_medium: coverUrl.optional().catch(undefined),
    })
    .optional(),
});

const cataloguePayload = z.object({ data: z.array(z.unknown()) });

/** A match with what ordering it needs, which the picker never sees. */
export type CatalogueHit = SongMatch & { popularity: number };

/**
 * Turn a search payload into hits, in the catalogue's order, every one
 * kept (`rankSongs` orders and collapses them). Tolerant on purpose: a
 * third party's response shape is not something this app can pin, so a
 * hit that does not fit is skipped and the rest are still offered, and
 * one with no rank counts as never played rather than failing.
 */
export function parseCatalogueResults(payload: unknown): CatalogueHit[] {
  const parsed = cataloguePayload.safeParse(payload);
  if (!parsed.success) return [];
  const hits: CatalogueHit[] = [];
  for (const raw of parsed.data.data) {
    const hit = catalogueHit.safeParse(raw);
    if (!hit.success) continue;
    hits.push({
      externalId: String(hit.data.id),
      title: cleanSongText(hit.data.title),
      artist: cleanSongText(hit.data.artist.name),
      album: cleanSongText(hit.data.album?.title) || null,
      artwork: hit.data.album?.cover_small ?? null,
      cover: hit.data.album?.cover_medium ?? null,
      popularity: Math.min(1, (hit.data.rank ?? 0) / RANK_SCALE),
    });
  }
  return hits;
}

/**
 * The rows a guest is offered for a query, best first, one per
 * recording, and without the ordering's working.
 */
export function orderCatalogueResults(query: string, payload: unknown): SongMatch[] {
  return rankSongs(query, parseCatalogueResults(payload), SEARCH_LIMIT).map((hit) => ({
    externalId: hit.externalId,
    title: hit.title,
    artist: hit.artist,
    album: hit.album,
    artwork: hit.artwork,
    cover: hit.cover,
  }));
}

/** What the guest typed, made safe to look up and to key a cache on. */
export function normaliseQuery(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_QUERY_LENGTH);
}

/**
 * Songs matching a query, the one most likely meant first. Throws
 * `SongSearchUnavailable` when the catalogue cannot be reached or does
 * not answer in time, so the route can say so rather than pretend the
 * song does not exist.
 */
export async function searchSongs(rawQuery: string): Promise<SongMatch[]> {
  const query = normaliseQuery(rawQuery);
  if (query.length < MIN_QUERY_LENGTH) return [];

  const key = query.toLowerCase();
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < CACHE_TTL_MS) return hit.matches;

  const url = new URL(ENDPOINT);
  url.searchParams.set("q", query);
  url.searchParams.set("limit", String(POOL_SIZE));

  let payload: unknown;
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Accept: "application/json" },
      cache: "no-store",
    });
    if (!response.ok) throw new SongSearchUnavailable(`catalogue answered ${response.status}`);
    payload = await response.json();
  } catch (error) {
    throw error instanceof SongSearchUnavailable
      ? error
      : new SongSearchUnavailable("catalogue unreachable", { cause: error });
  }

  const matches = orderCatalogueResults(query, payload);

  if (cache.size >= CACHE_MAX_ENTRIES) {
    // Maps iterate in insertion order, so the first key is the oldest.
    const oldest = cache.keys().next().value;
    if (oldest !== undefined) cache.delete(oldest);
  }
  cache.set(key, { at: now, matches });
  return matches;
}

/**
 * The album cover for a song, or null: not found, not sure it is the same
 * song (`coverFor`), or the catalogue is not answering. Never throws -
 * a missing cover is not worth failing anything over.
 */
export async function findCover(title: string, artist: string | null): Promise<string | null> {
  try {
    const matches = await searchSongs([title, artist].filter(Boolean).join(" "));
    return coverFor(matches, { title, artist });
  } catch {
    return null;
  }
}
