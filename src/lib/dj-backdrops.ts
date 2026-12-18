/**
 * The lyrics screen's backgrounds, and which one a song gets. Pure and
 * tested; the drawings are React Bits backgrounds (`src/components/react-bits`)
 * that the screen (`/wall/screen`) drives from djay's decks.
 *
 * The couple pick one from the planner, or leave it on Auto, which
 * chooses per song: something calm under a slow song, something that
 * moves under a fast one, never the same twice running, and the same
 * song always looking the same way after the same song - so a request
 * played twice in a night is recognisably itself.
 */

export const BACKDROPS = [
  "starfield",
  "rings",
  "tunnel",
  "lightfall",
  "ribbons",
  "silk",
  "bars",
  "grid",
  "contours",
  "waveform",
  "ferrofluid",
  "heatwave",
  "fibres",
  "satin",
  "chrome",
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
  silk: {
    label: "Silk",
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
};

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

/** The backdrops Auto chooses from for a song at `bpm`; every backdrop when the tempo is not known. */
export function backdropsFor(bpm: number | null): Backdrop[] {
  if (bpm === null || !Number.isFinite(bpm) || bpm <= 0) return [...BACKDROPS];
  const mood: Mood = bpm < CALM_BELOW_BPM ? "calm" : "lively";
  return BACKDROPS.filter((backdrop) => BACKDROP_INFO[backdrop].mood === mood || BACKDROP_INFO[backdrop].mood === "any");
}

/**
 * The backdrop to show. A choice other than Auto is shown whatever plays.
 * On Auto, nothing on air is the starfield - the room before the dancing
 * and between songs - and a song gets one of the backdrops its tempo suits,
 * by a hash of its key, passing over the backdrop shown before it so two
 * songs in a row never look alike.
 */
export function backdropFor({
  choice,
  songKey,
  bpm,
  previous,
}: {
  choice: BackdropChoice;
  /** The on-air song's key (`screenSongKey`), or null when nothing is on air. */
  songKey: string | null;
  bpm: number | null;
  /** The backdrop showing until now, or null. */
  previous: Backdrop | null;
}): Backdrop {
  if (choice !== "auto") return choice;
  if (songKey === null) return "starfield";
  const pool = backdropsFor(bpm);
  const fresh = pool.length > 1 ? pool.filter((backdrop) => backdrop !== previous) : pool;
  return fresh[hash(songKey) % fresh.length];
}
