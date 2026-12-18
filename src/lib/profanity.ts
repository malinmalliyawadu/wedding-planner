/**
 * Masking swear words, for the lyrics screen and the dance floor. Pure
 * and tested, like the other rule modules.
 *
 * The screen is a projector at a wedding, with grandparents and
 * children in the room and the words a metre high, so the strong ones
 * are shown as the radio edit would leave them: the first letter and a
 * star for every other one ("f***"). The first letter stays because the
 * room is singing along and needs to keep its place; a line of stars
 * reads as a fault on the screen.
 *
 * What is masked is the strong swearing, the sexual words and the
 * slurs. Mild words - damn, hell, crap, bloody - are left alone on
 * purpose: starring them looks prudish, and draws more eyes to the line
 * than the word itself would.
 *
 * Matching is per word, never across the line, because the failure that
 * gives a filter away is the innocent word it mangles: "class",
 * "cocktail", "Pussycat Dolls", "Scunthorpe". So most words have to be
 * the whole word, and only the few stems no innocent English word
 * contains are looked for inside one ("motherfucker", "bullshit").
 */

/** Whole words, after lower-casing and dropping apostrophes inside them. */
const WORDS = new Set([
  // Anatomy and sex.
  "ass", "asses", "asshole", "assholes", "asshat", "arse", "arsehole", "arseholes",
  "dumbass", "jackass", "smartass", "badass", "kickass",
  "dick", "dicks", "dickhead", "dickheads",
  "cock", "cocks",
  "pussy", "pussies",
  "tits", "titty", "titties",
  "cum", "cumming",
  "hoe", "hoes",
  // Insults.
  "bastard", "bastards", "bollocks",
  // Slurs.
  "fag", "fags", "faggot", "faggots", "fagot",
  "dyke", "dykes",
  "retard", "retards", "retarded",
  "kike", "kikes", "spic", "spics", "chink", "chinks",
]);

/** Words starting with one of these, unless they are an exception below. */
const PREFIXES = ["cunt", "nigg", "twat", "wank", "whore", "slut", "cocksuck"];

/**
 * Stems looked for anywhere in a word: no ordinary word contains them,
 * so compounds and spellings ("muthafucka", "shitty") need no list.
 * A letter may be held ("fuuuck"), as it is when it is sung.
 */
const STEMS = ["fuck", "shit", "bitch"].map(
  (stem) => new RegExp([...stem].map((letter) => `${letter}+`).join("")),
);

/** Innocent words the rules above would otherwise catch. */
const EXCEPTIONS = new Set(["niggle", "niggles", "niggled", "niggling", "shiitake"]);

/**
 * A word: letters, with apostrophes only between them, so "fuckin'"
 * keeps its trailing apostrophe and "don't" is one word. Anything
 * already starred in the source ("f**k") is not a word here and is left
 * as it was written.
 */
const WORD = /\p{L}+(?:['’]\p{L}+)*/gu;

function matchKey(word: string): string {
  return word
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/['’]/g, "");
}

/** Whether one word (no spaces) is one the screen masks. */
export function isProfane(word: string): boolean {
  const key = matchKey(word);
  if (key === "" || EXCEPTIONS.has(key)) return false;
  if (WORDS.has(key)) return true;
  if (PREFIXES.some((prefix) => key.startsWith(prefix))) return true;
  return STEMS.some((stem) => stem.test(key));
}

/** Keep the first letter, star every other letter; apostrophes stay where they are. */
function mask(word: string): string {
  const [first, ...rest] = word;
  return first + rest.map((char) => (/\p{L}/u.test(char) ? "*" : char)).join("");
}

/** `text` with every word `isProfane` finds masked, and nothing else changed. */
export function maskProfanity(text: string): string {
  return text.replace(WORD, (word) => (isProfane(word) ? mask(word) : word));
}

/**
 * A song's title and artist as a room reads them, masked like the
 * lyrics: the projector's song card, and every song on a guest's dance
 * floor. For drawing only - every lookup, key and match against a
 * request uses the song as it was given, or a masked title would stop
 * agreeing with the catalogue's.
 */
export function songAsShown(song: { title: string; artist: string | null }): { title: string; artist: string | null } {
  return { title: maskProfanity(song.title), artist: song.artist === null ? null : maskProfanity(song.artist) };
}
