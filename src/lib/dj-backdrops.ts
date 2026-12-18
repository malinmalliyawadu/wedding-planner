/**
 * The lyrics screen's backgrounds, and which one a song gets. Pure and
 * tested; the drawings are React Bits backgrounds (`src/components/react-bits`)
 * that the screen (`/wall/screen`) drives from djay's decks.
 *
 * The couple pick one from the planner, or leave it on Auto, which
 * chooses per song from the backdrops they have not left out of it:
 * something calm under a slow song, something that moves under a fast
 * one, never the same twice running, and the same song always looking the
 * same way after the same song - so a request played twice in a night is
 * recognisably itself.
 *
 * One backdrop is not a drawing but the night's own photographs: the
 * photo wall, the guests' uploads and the booth's prints drifting past
 * in tilted rows. It needs photographs to show, so Auto passes over it
 * until the album has a wall's worth (`MIN_ALBUM_PHOTOS`).
 */

export const BACKDROPS = [
  "starfield",
  "rings",
  "tunnel",
  "lightfall",
  "ribbons",
  "threads",
  "bars",
  "grid",
  "contours",
  "waveform",
  "ferrofluid",
  "heatwave",
  "fibres",
  "satin",
  "chrome",
  "photos",
  "acid-squares",
  "aurora",
  "colour-bends",
  "grid-scan",
  "hyperspeed",
  "iridescence",
  "light-pillar",
  "lightning",
  "liquid-ether",
  "orb",
  "plasma-wave",
  "prism",
  "prismatic-burst",
  "silk",
  "soft-aurora",
  "splash",
  "waves",
] as const;
export type Backdrop = (typeof BACKDROPS)[number];

export type BackdropChoice = Backdrop | "auto";
export const BACKDROP_CHOICES: readonly BackdropChoice[] = ["auto", ...BACKDROPS];

/**
 * Which songs a backdrop suits on Auto. The starfield is the room's own -
 * the guests' phones show the same stars - so it suits anything.
 */
type Mood = "calm" | "lively" | "any";

export const BACKDROP_INFO: Record<Backdrop, { label: string; mood: Mood; description: string }> = {
  starfield: {
    label: "Starfield",
    mood: "any",
    description: "Flying through the stars on the guests' phones, leaping into warp at the top of a phrase.",
  },
  rings: {
    label: "Rings",
    mood: "lively",
    description: "Rings of light that breathe with the beat and send out a ring at each phrase.",
  },
  tunnel: {
    label: "Tunnel",
    mood: "lively",
    description: "Racing down a tunnel of light that speeds up with the music.",
  },
  lightfall: {
    label: "Lightfall",
    mood: "lively",
    description: "Streaks of light falling like sparklers, stretching into warp at each phrase.",
  },
  ribbons: {
    label: "Ribbons",
    mood: "calm",
    description: "Ribbons of fine lines drifting in waves, swirling at each phrase.",
  },
  threads: {
    label: "Threads",
    mood: "calm",
    description: "Silk threads flowing slowly, swelling at each phrase.",
  },
  bars: {
    label: "Bars",
    mood: "lively",
    description: "Waves of light sliced into bars under the words, heaving with the music.",
  },
  grid: {
    label: "Grid",
    mood: "lively",
    description: "A faint grid that ripples on every beat, and from the middle at each phrase.",
  },
  contours: {
    label: "Contours",
    mood: "calm",
    description: "A landscape drawn in glowing contour lines, a pulse crossing it at each phrase.",
  },
  waveform: {
    label: "Waveform",
    mood: "calm",
    description: "Glowing threads weaving like a sound wave, a surge running along them at each phrase.",
  },
  ferrofluid: {
    label: "Ferrofluid",
    mood: "lively",
    description: "A sea of magnetic fluid whose spikes rise with the music, pulsing at each phrase.",
  },
  heatwave: {
    label: "Heatwave",
    mood: "lively",
    description: "Arcs of heat rising faster with the music, a heat wave running up them at each phrase.",
  },
  fibres: {
    label: "Fibres",
    mood: "calm",
    description: "Ribbons of fine glowing fibres folding through soft focus, a pulse along one at each phrase.",
  },
  satin: {
    label: "Satin",
    mood: "calm",
    description: "Satin waves rolling in from a hazy horizon, swelling at each phrase.",
  },
  chrome: {
    label: "Chrome",
    mood: "calm",
    description: "Liquid chrome swirling in a dark pool, a ripple dropping into it at each phrase.",
  },
  photos: {
    label: "Photo wall",
    mood: "any",
    description: "The night's photographs from the wall, drifting past in tilted rows, one lit up at each phrase.",
  },
  "acid-squares": {
    label: "Acid Squares",
    mood: "lively",
    description: "A floor of glossy tiles rolling like a swell, a ripple running across it at each phrase.",
  },
  aurora: {
    label: "Aurora",
    mood: "calm",
    description: "Curtains of light hanging from the top of the screen, rippling faster with the music and surging at each phrase.",
  },
  "colour-bends": {
    label: "Colour Bends",
    mood: "calm",
    description: "Soft bands of colour bending through the dark, breathing on the beat and surging on at each phrase.",
  },
  "grid-scan": {
    label: "Grid Scan",
    mood: "lively",
    description: "A room ruled in fine lines going back into the dark, a scan of light sweeping through it at each phrase.",
  },
  hyperspeed: {
    label: "Hyperspeed",
    mood: "lively",
    description: "Light trails racing down a winding night road, leaping forward at each phrase and easing back over a bar.",
  },
  iridescence: {
    label: "Iridescence",
    mood: "calm",
    description: "An oil-slick film of lilac and rose swirling slowly across the screen, stirred into a swirl at each phrase.",
  },
  "light-pillar": {
    label: "Light Pillar",
    mood: "calm",
    description: "A slow pillar of light turning at the edge of the screen, a pulse running up it at each phrase.",
  },
  lightning: {
    label: "Lightning",
    mood: "lively",
    description: "Two bolts of lightning crackling either side of the words, a strike coming down at each phrase.",
  },
  "liquid-ether": {
    label: "Liquid Ether",
    mood: "calm",
    description: "A fluid of light drifting on an unseen hand, a burst rippling through it at each phrase.",
  },
  orb: {
    label: "Orb",
    mood: "calm",
    description: "A great glowing orb framing the words, swirling with the music and pulsing at each phrase.",
  },
  "plasma-wave": {
    label: "Plasma Wave",
    mood: "lively",
    description: "Two beams of light twisting round each other, bending wider on the beat and bulging at each phrase.",
  },
  prism: {
    label: "Prism",
    mood: "calm",
    description: "A glowing prism turning slowly in the dark, breathing on the beat and spinning on at each phrase.",
  },
  "prismatic-burst": {
    label: "Prismatic Burst",
    mood: "lively",
    description: "Prismatic rays turning through the dark around a quiet centre, leaning in on the beat and spinning on at each phrase.",
  },
  silk: {
    label: "Silk",
    mood: "calm",
    description: "A sheet of silk flowing slowly in the dark, its folds lifting on the beat and a ripple running through it at each phrase.",
  },
  "soft-aurora": {
    label: "Soft Aurora",
    mood: "calm",
    description: "A single soft band of light waving across the top of the screen, a pulse running along it at each phrase.",
  },
  splash: {
    label: "Splash",
    mood: "lively",
    description: "Ink swirling round the edges of a dark pool, a splash landing in it at each phrase.",
  },
  waves: {
    label: "Waves",
    mood: "calm",
    description: "A field of fine lines drifting like a current, heaving on the beat and pushed aside by a ripple at each phrase.",
  },
};

/**
 * How many photographs the album needs before Auto will choose the photo
 * wall. Fewer and every row repeats the same handful, which reads as a
 * screen that is broken rather than a wall of the night. Chosen by hand,
 * the photo wall shows whatever there is.
 */
export const MIN_ALBUM_PHOTOS = 8;

/**
 * Below this a song is slow, on djay's reading of its tempo. Ballads and
 * first dances sit well under it and most dance music well over; a song
 * near it could go either way, and either backdrop suits it.
 */
export const CALM_BELOW_BPM = 100;

/** What the stored setting means; anything unknown (a backdrop since removed, say) is Auto. */
export function parseBackdropChoice(value: unknown): BackdropChoice {
  return typeof value === "string" && (BACKDROP_CHOICES as readonly string[]).includes(value)
    ? (value as BackdropChoice)
    : "auto";
}

/** FNV-1a: small, fast and well spread, which is all choosing from a handful needs. */
function hash(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * What the stored list of backdrops left out of Auto means: the ones it
 * names that still exist, in the order of `BACKDROPS`. Stored as the ones
 * left *out* rather than the ones kept in, so a backdrop added later joins
 * Auto without anyone opening the planner, and one since retired is
 * simply never matched.
 */
export function parseAutoExcluded(value: unknown): Backdrop[] {
  if (!Array.isArray(value)) return [];
  return BACKDROPS.filter((backdrop) => value.includes(backdrop));
}

/**
 * The backdrops Auto may choose from: every one the couple have not left
 * out, and the photo wall only once the album holds `MIN_ALBUM_PHOTOS`.
 * Leaving out all of them would leave Auto nothing to show, which the
 * planner refuses; should a stored list say so anyway, Auto uses them all.
 */
export function autoPool(excluded: readonly Backdrop[] = [], albumSize = 0): Backdrop[] {
  const shown = BACKDROPS.filter((backdrop) => backdrop !== "photos" || albumSize >= MIN_ALBUM_PHOTOS);
  const pool = shown.filter((backdrop) => !excluded.includes(backdrop));
  return pool.length > 0 ? pool : shown;
}

/**
 * The backdrops Auto chooses from for a song at `bpm`, out of those it is
 * allowed (`autoPool`, which keeps the photo wall back until the album is
 * big enough); all of those when the tempo is not known, and all
 * of them too when every backdrop that suits the tempo has been left out -
 * a backdrop of the wrong mood beats showing the same one all night.
 */
export function backdropsFor(bpm: number | null, albumSize: number, excluded: readonly Backdrop[] = []): Backdrop[] {
  const pool = autoPool(excluded, albumSize);
  if (bpm === null || !Number.isFinite(bpm) || bpm <= 0) return pool;
  const mood: Mood = bpm < CALM_BELOW_BPM ? "calm" : "lively";
  const suited = pool.filter((backdrop) => BACKDROP_INFO[backdrop].mood === mood || BACKDROP_INFO[backdrop].mood === "any");
  return suited.length > 0 ? suited : pool;
}

/**
 * The backdrop to show. A choice other than Auto is shown whatever plays,
 * left out of Auto or not - leaving one out is about what Auto picks -
 * except the photo wall with no photographs to put on it, which is the
 * starfield until the first one arrives.
 * On Auto, nothing on air is the starfield - the room before the dancing
 * and between songs - unless it has been left out, when the backdrop
 * already up stays up. A song gets one of the backdrops its tempo suits,
 * by a hash of its key, passing over the backdrop shown before it so two
 * songs in a row never look alike.
 */
export function backdropFor({
  choice,
  songKey,
  bpm,
  previous,
  albumSize,
  excluded = [],
}: {
  choice: BackdropChoice;
  /** The on-air song's key (`screenSongKey`), or null when nothing is on air. */
  songKey: string | null;
  bpm: number | null;
  /** The backdrop showing until now, or null. */
  previous: Backdrop | null;
  /** How many photographs the photo wall has to show. */
  albumSize: number;
  /** The backdrops the couple left out of Auto (`parseAutoExcluded`). */
  excluded?: readonly Backdrop[];
}): Backdrop {
  if (choice === "photos" && albumSize === 0) return "starfield";
  if (choice !== "auto") return choice;
  if (songKey === null) {
    const pool = autoPool(excluded, albumSize);
    if (pool.includes("starfield")) return "starfield";
    return previous !== null && pool.includes(previous) ? previous : pool[0];
  }
  const pool = backdropsFor(bpm, albumSize, excluded);
  const fresh = pool.length > 1 ? pool.filter((backdrop) => backdrop !== previous) : pool;
  return fresh[hash(songKey) % fresh.length];
}
