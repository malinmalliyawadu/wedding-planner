import { stripVersionTags } from "./songs";

/**
 * Ordering a catalogue's answer to "which song did you mean".
 *
 * The catalogue's own order is a loose relevance that pays no attention
 * to how often a track is played: a search for "Dancing Queen" puts a
 * film soundtrack, two covers nobody has heard of and a K-pop song of
 * the same name ahead of ABBA's second-most-played release, and a
 * search for "perfect" offers a song that is not called anything like
 * it, matched on its lyrics. So the server asks for a wide pool and
 * orders it here, by three things in turn:
 *
 * 1. **How much of what was typed the song accounts for**, in its title
 *    or its artist. Every word typed has to be somewhere for a song to
 *    be a real answer; one that matched on lyrics or an album name
 *    sinks below all of them. The last word may be half typed, since
 *    the picker searches as you go.
 * 2. **How much of the title was typed.** "Perfect" is Ed Sheeran's
 *    "Perfect" before it is "Perfect Strangers". A parenthetical does
 *    not count against it: "I Wanna Dance with Somebody" names all of
 *    Whitney's "I Wanna Dance with Somebody (Who Loves Me)".
 * 3. **How often it is played**, which is what puts the song everyone
 *    means ahead of every other song with the same name. Weighted so a
 *    very popular song whose title was half typed still beats an
 *    obscure one whose title was typed whole.
 *
 * Popularity is then discounted for what is almost never what a guest
 * means: karaoke tracks, lullaby and piano covers, sped-up edits (a
 * quarter), and live, acoustic and remixed versions (a little over
 * half). Neither discount applies when the guest asked for one -
 * "dancing queen live" wants the live one.
 *
 * Finally each recording is offered once: the album, the best-of and
 * the anniversary edition of the same song by the same artist collapse
 * into whichever scored best, which is usually the original release.
 *
 * Pure and generic: the catalogue's own fields are mapped onto
 * `Candidate` in `song-search.ts`, the only file that knows them.
 */

export type Candidate = {
  title: string;
  artist: string;
  album: string | null;
  /** How often it is played, 0 to 1, comparable within one catalogue. */
  popularity: number;
};

/** Every word typed found in the title or artist: worth the most. */
const MATCH_WEIGHT = 2;
/** All of the title typed. */
const TITLE_WEIGHT = 1;
/** The most played song. Less than the title, more than half of it. */
const POPULARITY_WEIGHT = 1.2;

/** Karaoke, covers and novelty edits keep this share of their popularity. */
const DERIVATIVE_DISCOUNT = 0.25;
/** Live, acoustic and remixed versions keep this share. */
const VARIANT_DISCOUNT = 0.6;

/**
 * Words that mark a track as a stand-in for a song rather than the song.
 * Looked for in the title's brackets, the artist and the album, because
 * cover mills say so in whichever one their distributor had a field for:
 * "(Piano Karaoke Version)", "Sing2Piano", "Violin Covers Pt. III".
 */
const DERIVATIVE_IN_TITLE =
  /\b(karaoke|instrumentals?|covers?|tribute|originally performed|made famous|in the style of|sped up|speed up|slowed|reverb|nightcore|lullaby|lullabies|8 bit|music box|backing track|a ?cappella|tabata|workout|piano version|violin version|cello version|guitar version|string quartet)\b/;
const DERIVATIVE_IN_ARTIST =
  /\b(karaoke|tribute|covers?|lullaby|lullabies|nightcore|sped up|slowed|tabata|workout|8 bit|music box|backing tracks?)\b/;
const DERIVATIVE_IN_ALBUM =
  /\b(karaoke|tribute|covers?|lullaby|lullabies|babies love|for kids|sped up|slowed|tabata|workout|8 bit|music box|instrumentals?|originally performed|made famous|in the style of)\b/;

/**
 * Another take on the song by its own artist, or a reworking of it:
 * fine to offer, but not ahead of the recording people know. Remasters
 * are absent on purpose - a remaster *is* the recording people know.
 */
const VARIANT =
  /\b(live|remix|mix|edit|acoustic|demo|version|sessions?|rework|bootleg|mashup|extended|dub|unplugged|rehearsal)\b/;

/**
 * Words of a title, artist or query, lower-cased, without diacritics or
 * punctuation. An apostrophe joins rather than splits, so "cant" typed
 * finds "Can't" - and "Cant Help Falling In Love" on one Elvis album
 * collapses into "Can't Help Falling in Love" on the next.
 */
export function rankingWords(text: string): string[] {
  return text
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/['’‘`]/g, "")
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
}

/**
 * A title split into the song's name and everything hung off it: every
 * bracketed group wherever it sits, a dashed suffix that names a
 * version, and an unbracketed "feat." credit.
 */
export function splitTitle(title: string): { main: string; extras: string } {
  const extras: string[] = [];
  let main = title.replace(/\(([^()]*)\)|\[([^[\]]*)\]/g, (_, round, square) => {
    extras.push(round ?? square);
    return " ";
  });
  const feat = /\s(feat\.?|ft\.?|featuring)\s.*$/i.exec(main);
  if (feat) {
    extras.push(feat[0]);
    main = main.slice(0, feat.index);
  }
  // A dashed suffix naming a version, or the release it came off
  // ("Can't Help Falling in Love - Single"), is not part of the name.
  let bare = stripVersionTags(main);
  const release = /\s+-\s+(single|ep|album version|bonus track)\s*$/i.exec(bare);
  if (release) bare = bare.slice(0, release.index);
  if (bare !== main.trim()) extras.push(main.trim().slice(bare.length));
  main = bare.replace(/\s+/g, " ").trim();
  // A title that is nothing but brackets is its own name.
  return main ? { main, extras: extras.join(" ") } : { main: title.trim(), extras: "" };
}

/** A word of the query found in `words`; the last may be half typed. */
function found(word: string, isLast: boolean, words: readonly string[]): boolean {
  return words.some((w) => w === word || (isLast && w.startsWith(word)));
}

type Scored<T> = { candidate: T; score: number; identity: string; order: number };

function score<T extends Candidate>(query: readonly string[], asked: AskedFor, candidate: T): number {
  const { main, extras } = splitTitle(candidate.title);
  const titleWords = rankingWords(candidate.title);
  const mainWords = rankingWords(main);
  const artistWords = rankingWords(candidate.artist);
  const searchable = [...titleWords, ...artistWords];

  const last = query.length - 1;
  const matched = query.filter((w, i) => found(w, i === last, searchable)).length / query.length;

  const share = (words: readonly string[]) =>
    words.length === 0
      ? 0
      : words.filter((t) => query.some((w, i) => w === t || (i === last && t.startsWith(w))))
          .length / words.length;
  // Naming the artist outright is as good as naming the title: "beyonce"
  // is a request for her songs, not for the songs called "Beyoncé".
  const named = Math.max(share(mainWords), share(artistWords));

  let popularity = Math.min(1, Math.max(0, candidate.popularity));
  const extraText = rankingWords(extras).join(" ");
  const derivative =
    DERIVATIVE_IN_TITLE.test(extraText) ||
    DERIVATIVE_IN_ARTIST.test(artistWords.join(" ")) ||
    DERIVATIVE_IN_ALBUM.test(rankingWords(candidate.album ?? "").join(" "));
  // A karaoke track is usually a "version" too; asking for karaoke
  // waives both discounts, not only the first.
  if (derivative) {
    if (!asked.derivative) popularity *= DERIVATIVE_DISCOUNT;
  } else if (VARIANT.test(extraText) && !asked.variant) {
    popularity *= VARIANT_DISCOUNT;
  }

  return MATCH_WEIGHT * matched + TITLE_WEIGHT * named + POPULARITY_WEIGHT * popularity;
}

type AskedFor = { derivative: boolean; variant: boolean };

/**
 * One recording: the song's name, version tags dropped, and its artist.
 * Deliberately not `songKey`, which is stored and must not move; this
 * one only has to agree with itself for the length of one search.
 */
function identity(candidate: Candidate): string {
  return [...rankingWords(stripVersionTags(candidate.title)), "/", ...rankingWords(candidate.artist)].join(" ");
}

/**
 * The candidates in the order a guest should see them, one row per
 * recording. `limit` caps the answer after collapsing, so a pool full of
 * one song's reissues still fills the list with different songs.
 */
export function rankSongs<T extends Candidate>(
  rawQuery: string,
  candidates: readonly T[],
  limit = Infinity,
): T[] {
  const query = rankingWords(rawQuery);
  const queryText = query.join(" ");
  const asked: AskedFor = {
    derivative:
      DERIVATIVE_IN_TITLE.test(queryText) ||
      DERIVATIVE_IN_ARTIST.test(queryText) ||
      DERIVATIVE_IN_ALBUM.test(queryText),
    variant: VARIANT.test(queryText),
  };

  const best = new Map<string, Scored<T>>();
  candidates.forEach((candidate, order) => {
    const scored: Scored<T> = {
      candidate,
      score: query.length === 0 ? candidate.popularity : score(query, asked, candidate),
      identity: identity(candidate),
      order,
    };
    const held = best.get(scored.identity);
    if (!held || scored.score > held.score) {
      // A better release takes the place of the first one seen, not its own:
      // the group sorts by its best score anyway.
      best.set(scored.identity, held ? { ...scored, order: held.order } : scored);
    }
  });

  return [...best.values()]
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, limit)
    .map((s) => s.candidate);
}
