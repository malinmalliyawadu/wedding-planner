import { z } from "zod";
import { maskProfanity } from "./profanity";
import { sameSongLoosely } from "./songs";

/**
 * Synced lyrics for the lyrics screen (`/wall/screen`): reading them,
 * choosing them, and finding the line that is being sung. Pure, like
 * the other rule modules - the network is `lyrics-search.ts`.
 *
 * Lyrics come as LRC: a line of text behind the time it is sung,
 * `[01:17.48]Ooh, you can dance`. The times are in the song's own
 * seconds, which is exactly what djay's `playback/time` counts, so a
 * deck's position looks its line up directly whatever tempo the deck is
 * synced to.
 */

export type LyricLine = {
  /** When the line is sung, in milliseconds into the song. */
  atMs: number;
  /** The words; empty for a gap with nothing sung. */
  text: string;
};

export type Lyrics =
  /** Lines to show in time with the song. */
  | { kind: "synced"; lines: LyricLine[] }
  /** The catalogue says there are no words. */
  | { kind: "instrumental" }
  /** Words, but no times: nothing the screen can follow, so it shows the song instead. */
  | { kind: "unsynced" }
  /** Nobody has written this one down. */
  | { kind: "missing" };

/** `[mm:ss]`, `[mm:ss.x]`, `[mm:ss.xx]` or `[mm:ss.xxx]`; a colon before the fraction is seen too. */
const STAMP = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/y;
const OFFSET = /^\s*\[offset:\s*([+-]?\d+)\s*\]\s*$/i;
/** Word timings in "enhanced" LRC, `<00:17.48>`; the screen shows whole lines. */
const WORD_STAMP = /<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>/g;

/**
 * Lines from LRC, in the order they are sung. Metadata tags (`[ar:...]`)
 * and anything without a time are dropped; a line sung more than once
 * (`[00:12.00][01:40.00]Chorus`) appears at each time. `[offset:+250]`
 * is honoured: positive means the words come that much sooner.
 */
export function parseLrc(text: string): LyricLine[] {
  let offsetMs = 0;
  const lines: LyricLine[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const offset = OFFSET.exec(raw);
    if (offset) {
      offsetMs = Number(offset[1]);
      continue;
    }
    const stamps: number[] = [];
    let at = raw.search(/\S|$/);
    STAMP.lastIndex = at;
    for (let match = STAMP.exec(raw); match; match = STAMP.exec(raw)) {
      const [, minutes, seconds, fraction = ""] = match;
      // A fraction of one digit is tenths, two hundredths, three thousandths.
      const ms = fraction === "" ? 0 : Math.round(Number(fraction) * 10 ** (3 - fraction.length));
      stamps.push((Number(minutes) * 60 + Number(seconds)) * 1000 + ms);
      at = STAMP.lastIndex;
    }
    if (stamps.length === 0) continue;
    const words = raw.slice(at).replace(WORD_STAMP, "").replace(/\s+/g, " ").trim();
    for (const stamp of stamps) lines.push({ atMs: stamp, text: words });
  }
  // Applied at the end, because the tag may come after the lines it moves.
  for (const line of lines) line.atMs = Math.max(0, line.atMs - offsetMs);
  // Stable, so two lines at one time stay in the order they were written.
  lines.sort((a, b) => a.atMs - b.atMs);
  // Runs of gaps say no more than one gap, and a gap before the first
  // words says nothing at all.
  const kept: LyricLine[] = [];
  for (const line of lines) {
    if (line.text === "" && (kept.length === 0 || kept[kept.length - 1].text === "")) continue;
    kept.push(line);
  }
  return kept;
}

/**
 * The line being sung at `ms`: the last one that has started, or -1
 * before the first. A binary search, because it runs every frame.
 */
export function lineIndexAt(lines: readonly LyricLine[], ms: number): number {
  let low = 0;
  let high = lines.length - 1;
  let found = -1;
  while (low <= high) {
    const mid = (low + high) >> 1;
    if (lines[mid].atMs <= ms) {
      found = mid;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  return found;
}

// ---------------------------------------------------------------------------
// Choosing among the catalogue's answers.

/**
 * One answer from the lyrics catalogue (LRCLIB). Only the fields used
 * are named, and every one but the names may be missing.
 */
const lyricsRecord = z.object({
  trackName: z.string().min(1),
  artistName: z.string().min(1),
  duration: z.number().positive().nullish(),
  instrumental: z.boolean().nullish(),
  plainLyrics: z.string().nullish(),
  syncedLyrics: z.string().nullish(),
});
export type LyricsRecord = z.infer<typeof lyricsRecord>;

/**
 * Records from a catalogue payload: one record (its `get`) or a list
 * (its `search`). Tolerant like `parseCatalogueResults`: a record that
 * does not fit is skipped, not fatal.
 */
export function parseLyricsRecords(payload: unknown): LyricsRecord[] {
  const list = Array.isArray(payload) ? payload : [payload];
  return list.flatMap((raw) => {
    const record = lyricsRecord.safeParse(raw);
    return record.success ? [record.data] : [];
  });
}

/**
 * How far a record's length may be from the deck's and still be the
 * same recording. A radio edit and an album version share a name and
 * not their timings, and lyrics a verse out of step are worse than
 * none; but the catalogue's lengths are rounded and djay's are exact.
 */
export const DURATION_TOLERANCE_S = 4;

export type WantedSong = { title: string; artist: string | null; durationS: number | null };

/**
 * The best lyrics among `records` for the song on the deck.
 *
 * Only records of the same song count, matched the way a song on air is
 * matched to a request (`sameSongLoosely`), so the catalogue's "A. R.
 * Rahman" agrees with djay's "A.R. Rahman & The Pussycat Dolls". When
 * the deck knows its length, records of a different length are dropped
 * as other recordings. Of the rest, synced lyrics win, closest in length
 * first.
 */
export function pickLyrics(records: readonly LyricsRecord[], want: WantedSong): Lyrics {
  const candidates = records
    .filter((record) => sameSongLoosely({ title: record.trackName, artist: record.artistName }, want))
    .map((record) => ({
      record,
      gap:
        want.durationS !== null && record.duration != null
          ? Math.abs(record.duration - want.durationS)
          : DURATION_TOLERANCE_S,
    }))
    .filter(({ gap }) => gap <= DURATION_TOLERANCE_S)
    .sort((a, b) => a.gap - b.gap);

  for (const { record } of candidates) {
    if (!record.syncedLyrics) continue;
    const lines = parseLrc(record.syncedLyrics);
    if (lines.some((line) => line.text !== "")) return { kind: "synced", lines };
  }
  if (candidates.some(({ record }) => record.plainLyrics?.trim())) return { kind: "unsynced" };
  if (candidates.some(({ record }) => record.instrumental)) return { kind: "instrumental" };
  return { kind: "missing" };
}

/**
 * The lyrics as the room sees them: swear words masked (`profanity.ts`).
 * Applied where the words leave the server for the screen, so the
 * catalogue's own text is what is cached and matched, and the projector
 * never holds the unmasked line at all.
 */
export function cleanLyrics(lyrics: Lyrics): Lyrics {
  if (lyrics.kind !== "synced") return lyrics;
  return { kind: "synced", lines: lyrics.lines.map((line) => ({ ...line, text: maskProfanity(line.text) })) };
}
