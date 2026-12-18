/**
 * Song requests, the pure half.
 *
 * A household may ask for up to three songs on the reply card.
 * Most are picked from an autocomplete over a music catalogue, some are
 * typed because the catalogue did not have them or was not answering,
 * and the couple want to know when two households asked for the same
 * one. Everything here is what "the same one" means and how a submitted
 * list is tidied; nothing here touches the network or the database.
 */

/** Optional, and never more than this. Three is a request; ten is a set list. */
export const MAX_SONG_REQUESTS = 3;

/** Longest title or artist that is stored. Anything longer is not a song. */
export const MAX_SONG_TEXT = 200;

export type SongRequest = {
  title: string;
  /** Null when the request was typed rather than picked. */
  artist: string | null;
  /** The catalogue's track id when picked, so provenance survives. */
  externalId: string | null;
};

/** A song the catalogue found, as the autocomplete offers it. */
export type SongMatch = {
  externalId: string;
  title: string;
  artist: string;
  album: string | null;
  /** A small cover image, for telling the single from the live album. */
  artwork: string | null;
  /** The same cover at 250px, for the dance floor's queue. */
  cover: string | null;
};

/**
 * The album cover for a song, from a catalogue search for it - but only
 * when a match is the same song by `songKey`. A search for a typed
 * "Hallelujah" returns a dozen artists' covers, and showing the wrong one
 * on the dance floor would be worse than showing none, so a request with
 * no artist only gets a cover if the catalogue agrees on the words, which
 * it rarely will. The same rule that says "already on the list", except
 * that a match crediting more (or fewer) artists counts when nothing
 * matches exactly (`sameSongLoosely`): a song the DJ played comes in
 * with Apple Music's credits, which are often longer than the catalogue's.
 */
export function coverFor(
  matches: readonly SongMatch[],
  song: { title: string; artist: string | null },
): string | null {
  const match =
    matches.find((m) => sameSong(m, song)) ?? matches.find((m) => sameSongLoosely(m, song));
  return match ? (match.cover ?? match.artwork) : null;
}

/**
 * Version tags a catalogue hangs off a title: "(Remastered 2011)",
 * "[Live]", "- Radio Edit". Two households asking for the single and the
 * remaster asked for the same song, and it goes on the playlist once.
 *
 * A bracketed suffix is always a tag. A dashed one is only a tag when it
 * says so - "ABBA - Dancing Queen" typed on the card is an artist and a
 * title, not a title and a version.
 */
const BRACKETED_SUFFIX = /\s*(\([^()]*\)|\[[^\[\]]*\])\s*$/;
const DASHED_SUFFIX = /\s+-\s+([^-]*)$/;
const VERSION_WORDS =
  /\b(remaster(?:ed)?|live|edit|version|mix|remix|mono|stereo|acoustic|demo|instrumental|deluxe|extended|radio|feat\.?|ft\.?|featuring|\d{4})\b/i;

export function stripVersionTags(title: string): string {
  let bare = title.trim();
  // Repeatedly: "Song (Live) [Remastered]" carries two.
  for (;;) {
    let next = bare.replace(BRACKETED_SUFFIX, "");
    const dashed = DASHED_SUFFIX.exec(next);
    if (dashed && VERSION_WORDS.test(dashed[1])) {
      next = next.slice(0, dashed.index);
    }
    if (next === bare || next.trim() === "") return bare;
    bare = next;
  }
}

function words(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
}

/**
 * The identity of a song for matching purposes.
 *
 * Case, punctuation, diacritics and version tags are dropped, and the
 * words of the title and artist are sorted together, so "ABBA - Dancing
 * Queen" typed by one household and "Dancing Queen" by ABBA picked by
 * another come out equal. A typed request with no artist keys on the
 * title alone, and so does not match a picked one - "Hallelujah" on its
 * own is not a song anyone can be sure of, and it is right not to
 * pretend otherwise.
 */
export function songKey(title: string, artist: string | null): string {
  return [...words(stripVersionTags(title)), ...words(artist ?? "")]
    .sort()
    .join(" ");
}

export function sameSong(
  a: { title: string; artist: string | null },
  b: { title: string; artist: string | null },
): boolean {
  return songKey(a.title, a.artist) === songKey(b.title, b.artist);
}

/**
 * The same song, allowing one side to credit more artists than the other.
 *
 * Catalogues disagree about credits far more than about titles. Deezer
 * has "Jai Ho! (You Are My Destiny)" by A. R. Rahman; Apple Music, which
 * is what djay reports, has it by "A.R. Rahman & The Pussycat Dolls".
 * `songKey` folds every artist word into the key, so the two never meet,
 * and a request djay played would read as the DJ's own choice.
 *
 * So: the titles must agree exactly as `songKey` sees them, and one
 * side's artist must appear, word for word and in order, inside the
 * other's. "A R Rahman" sits inside "A R Rahman and The Pussycat Dolls";
 * "ABBA" does not sit inside "Glee Cast". Contiguous on purpose, so a
 * long credit cannot collect a short one's words from all over the line.
 *
 * Where either side has no artist this is plain `sameSong`: a typed
 * "ABBA - Dancing Queen" carries its artist in the title, and a bare
 * "Hallelujah" must still match nothing with an artist.
 *
 * This is for matching a song against what was *seen* - on air, or in a
 * catalogue's answer - never for "already on the list", where two
 * requests credited differently are rare and a false match would turn a
 * guest away.
 */
export function sameSongLoosely(
  a: { title: string; artist: string | null },
  b: { title: string; artist: string | null },
): boolean {
  if (sameSong(a, b)) return true;
  const artistA = words(a.artist ?? "");
  const artistB = words(b.artist ?? "");
  if (artistA.length === 0 || artistB.length === 0) return false;
  const titleKey = (title: string) => words(stripVersionTags(title)).sort().join(" ");
  if (titleKey(a.title) !== titleKey(b.title)) return false;
  const [short, long] = artistA.length <= artistB.length ? [artistA, artistB] : [artistB, artistA];
  return containsRun(long, short);
}

function containsRun(haystack: readonly string[], run: readonly string[]): boolean {
  for (let start = 0; start + run.length <= haystack.length; start++) {
    if (run.every((word, i) => haystack[start + i] === word)) return true;
  }
  return false;
}

/** The playlist's line for a request: the title, and the artist if known. */
export function describeSong(song: { title: string; artist: string | null }): string {
  return song.artist ? `${song.title} - ${song.artist}` : song.title;
}

export type PlaylistEntry = {
  title: string;
  artist: string | null;
  /** Every household that asked for it, in the order their requests were stored. */
  householdIds: number[];
};

/**
 * Every song asked for, once each, the most requested first.
 *
 * Requests are matched by `songKey` - the same way the reply card tells a
 * guest a song is already on the list - so what the couple see here and
 * what a guest was told cannot disagree. Where a typed request and a
 * picked one match, the picked form is shown: it carries the artist apart
 * from the title, which the typed one ran together on one line.
 */
export function buildPlaylist(
  requests: { householdId: number; title: string; artist: string | null }[],
): PlaylistEntry[] {
  const byKey = new Map<string, PlaylistEntry>();
  for (const song of requests) {
    const key = songKey(song.title, song.artist);
    const entry = byKey.get(key);
    if (!entry) {
      byKey.set(key, {
        title: song.title,
        artist: song.artist,
        householdIds: [song.householdId],
      });
      continue;
    }
    if (!entry.artist && song.artist) {
      entry.title = song.title;
      entry.artist = song.artist;
    }
    if (!entry.householdIds.includes(song.householdId)) {
      entry.householdIds.push(song.householdId);
    }
  }
  return [...byKey.values()].sort(
    (a, b) =>
      b.householdIds.length - a.householdIds.length ||
      a.title.localeCompare(b.title),
  );
}

/** One line of whitespace, trimmed, and never longer than is stored. */
export function cleanSongText(text: string | null | undefined): string {
  return (text ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_SONG_TEXT);
}

/**
 * Tidy a submitted list: trim, drop blanks, drop repeats (the first
 * mention wins) and cap it. The order is kept, because the first song a
 * household thought of is the one they most want to hear.
 */
export function normaliseSongRequests(input: SongRequest[]): SongRequest[] {
  const kept: SongRequest[] = [];
  for (const raw of input) {
    const title = cleanSongText(raw.title);
    if (title === "") continue;
    const artist = cleanSongText(raw.artist) || null;
    const externalId = cleanSongText(raw.externalId) || null;
    const song = { title, artist, externalId };
    if (kept.some((other) => sameSong(other, song))) continue;
    kept.push(song);
    if (kept.length === MAX_SONG_REQUESTS) break;
  }
  return kept;
}

/** A catalogue hit with what the server knows about it. */
export type SongSearchResult = SongMatch & {
  /** Another household has already asked for this one. Whose is not said. */
  alreadyRequested: boolean;
};

/** What `/i/[token]/songs` answers with. */
export type SongSearchResponse =
  | { results: SongSearchResult[] }
  | { error: "not_found" | "slow_down" | "unavailable" };

const MINOR_WORDS = new Set(["a", "an", "and", "as", "at", "by", "for", "in", "of", "on", "or", "the", "to"]);

/**
 * A request typed into the search box when the catalogue had nothing,
 * tidied into the shape a picked one has. What a guest types is usually
 * all lower case, and it goes up on every phone in the room as typed,
 * so a lower-case entry is title-cased (minor words stay small except
 * first). Anything with a capital in it is left exactly as written - the
 * guest meant it. "Title - Artist" is split into the two, as the search
 * box suggests asking.
 */
export function tidyTypedRequest(text: string): { title: string; artist: string | null } {
  const clean = cleanSongText(text);
  const dash = clean.match(/^(.+?)\s+[-–]\s+(.+)$/);
  const [title, artist] = dash ? [dash[1], dash[2]] : [clean, null];
  return { title: titleCase(title), artist: artist === null ? null : titleCase(artist) };
}

function titleCase(text: string): string {
  if (text !== text.toLowerCase()) return text;
  return text
    .split(" ")
    .map((word, i) =>
      i > 0 && MINOR_WORDS.has(word) ? word : word.charAt(0).toUpperCase() + word.slice(1),
    )
    .join(" ");
}
