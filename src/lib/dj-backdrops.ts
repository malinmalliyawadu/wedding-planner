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
 *
 * Each backdrop has looks: the room's own, and React Bits' presets for
 * it (`BACKDROP_LOOKS`). A song is shown one look of one backdrop, and
 * what Auto may choose from, or what the couple choose, can be either -
 * a whole backdrop or a single look.
 */

import { REACT_BITS_PRESETS, type BackdropPresets } from "@/components/react-bits/presets";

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

/**
 * A backdrop's looks. The first is always the room's own: the backdrop
 * as the screen has always drawn it, in the room's four lights and tuned
 * so the words read over it. The rest are React Bits' presets for it
 * (`REACT_BITS_PRESETS`), drawn in their own colours, laid over that
 * tuning by `backdrop.tsx`. Satin, Colour Bends and Splash have only the
 * room's, because React Bits gives them no presets.
 */
export const ROOM_LOOK = "room";

/** One of a backdrop's looks, written `backdrop:look` - which is also how it is stored. */
export type LookRef = `${Backdrop}:${string}`;

export interface LookInfo {
  /** Upstream's key for the preset, or `ROOM_LOOK`. */
  id: string;
  label: string;
  /** The look's own mood, which is its backdrop's unless the preset says otherwise (`LOOK_MOODS`). */
  mood: Mood;
}

/**
 * Looks whose preset moves at a different pace from the backdrop it
 * belongs to: a tunnel is lively, but its "Calm" preset slows the cables
 * to a drift and thins the pulses, and suits a ballad better than most
 * of the calm backdrops do. Only where the preset plainly says so - the
 * word in its name, or a doubled speed - so a look's mood is never a
 * judgement about which picture is nicer.
 */
const LOOK_MOODS: Partial<Record<LookRef, Mood>> = {
  "starfield:hyperdrive": "lively",
  "starfield:drift": "calm",
  "photos:rush": "lively",
  "photos:calm": "calm",
  "tunnel:calm": "calm",
  "ferrofluid:calm": "calm",
  "grid:calm": "calm",
  "plasma-wave:calm": "calm",
  "lightning:calm": "calm",
  "waves:rain": "lively",
  "waves:dune": "lively",
};

const PRESETS: Partial<Record<Backdrop, BackdropPresets>> = REACT_BITS_PRESETS;

export const BACKDROP_LOOKS: Record<Backdrop, readonly LookInfo[]> = (() => {
  const looks = {} as Record<Backdrop, readonly LookInfo[]>;
  for (const backdrop of BACKDROPS) {
    const mood = BACKDROP_INFO[backdrop].mood;
    looks[backdrop] = [
      { id: ROOM_LOOK, label: "Room", mood },
      ...(PRESETS[backdrop]?.looks ?? []).map(({ id, label }) => ({
        id,
        label,
        mood: LOOK_MOODS[`${backdrop}:${id}`] ?? mood,
      })),
    ];
  }
  return looks;
})();

/** Every look of every backdrop, backdrop by backdrop in the order of `BACKDROPS`, the room's first. */
export const LOOK_REFS: readonly LookRef[] = BACKDROPS.flatMap((backdrop) =>
  BACKDROP_LOOKS[backdrop].map(({ id }): LookRef => `${backdrop}:${id}`),
);

const LOOK_INDEX = new Map<string, { backdrop: Backdrop; info: LookInfo }>(
  BACKDROPS.flatMap((backdrop) =>
    BACKDROP_LOOKS[backdrop].map((info) => [`${backdrop}:${info.id}`, { backdrop, info }]),
  ),
);

export const roomLook = (backdrop: Backdrop): LookRef => `${backdrop}:${ROOM_LOOK}`;

/** Whose look this is, and which of its looks. Only for a real look (`isLookRef`). */
export function splitLook(ref: LookRef): { backdrop: Backdrop; look: LookInfo } {
  const entry = LOOK_INDEX.get(ref);
  if (!entry) throw new Error(`Unknown look: ${ref}`);
  return { backdrop: entry.backdrop, look: entry.info };
}

export const backdropOf = (ref: LookRef): Backdrop => splitLook(ref).backdrop;

export function isLookRef(value: unknown): value is LookRef {
  return typeof value === "string" && LOOK_INDEX.has(value);
}

function isBackdrop(value: unknown): value is Backdrop {
  return typeof value === "string" && (BACKDROPS as readonly string[]).includes(value);
}

/**
 * What the couple chose in the planner: Auto, a backdrop - which then
 * wears a different one of its looks each song - or one look of one
 * backdrop, shown whatever plays.
 */
export type BackdropChoice = "auto" | Backdrop | LookRef;

/**
 * What the stored setting means; anything unknown (a backdrop or a look
 * since removed, say) is Auto. A choice stored before backdrops had looks
 * is a backdrop's name, which is still a choice - the backdrop, now in
 * all its looks.
 */
export function parseBackdropChoice(value: unknown): BackdropChoice {
  return value === "auto" || isBackdrop(value) || isLookRef(value) ? value : "auto";
}

/** What can be left out of Auto: a whole backdrop, or one of its looks. */
export type AutoExclusion = Backdrop | LookRef;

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
 * What the stored list of what is left out of Auto means: the backdrops
 * and looks it names that still exist, each backdrop followed by its
 * looks, in the order of `LOOK_REFS` - and a look not at all where its
 * whole backdrop is left out, which already says it. Stored as what is
 * left *out* rather than what is kept in, so a backdrop or a look added
 * later joins Auto without anyone opening the planner, and one since
 * retired is simply never matched. A list from before looks names only
 * backdrops, and means what it always did.
 */
export function parseAutoExcluded(value: unknown): AutoExclusion[] {
  if (!Array.isArray(value)) return [];
  return BACKDROPS.flatMap((backdrop): AutoExclusion[] =>
    value.includes(backdrop) ? [backdrop] : looksOf(backdrop).filter((ref) => value.includes(ref)),
  );
}

/** A backdrop's looks, as refs. */
export const looksOf = (backdrop: Backdrop): LookRef[] =>
  BACKDROP_LOOKS[backdrop].map(({ id }): LookRef => `${backdrop}:${id}`);

/**
 * The list of what is left out of Auto with one backdrop or one look put
 * in or left out, in its canonical form (`parseAutoExcluded`): a
 * backdrop all of whose looks are left out is written as the backdrop,
 * and putting one look of a backdrop left out whole back in leaves out
 * the rest of its looks one by one. Putting a backdrop in puts in every
 * look of it. Whether the result leaves Auto anything is the caller's
 * question (`leavesAutoNothing`).
 */
export function withLeftOut(
  excluded: readonly AutoExclusion[],
  target: AutoExclusion,
  leftOut: boolean,
): AutoExclusion[] {
  const backdrop = isLookRef(target) ? backdropOf(target) : target;
  const looks = looksOf(backdrop);
  const out = looks.filter((ref) => (ref === target || target === backdrop ? leftOut : isLeftOut(ref, excluded)));
  const others = excluded.filter((entry) => entry !== backdrop && !(looks as readonly string[]).includes(entry));
  const mine: AutoExclusion[] = out.length === looks.length ? [backdrop] : out;
  return parseAutoExcluded([...others, ...mine]);
}

/** Whether a list of what is left out leaves Auto no look at all - which the planner refuses. */
export function leavesAutoNothing(excluded: readonly AutoExclusion[]): boolean {
  return LOOK_REFS.every((ref) => isLeftOut(ref, excluded));
}

/** Whether a look is left out of Auto, by itself or with its whole backdrop. */
export function isLeftOut(ref: LookRef, excluded: readonly AutoExclusion[]): boolean {
  return excluded.includes(ref) || excluded.includes(backdropOf(ref));
}

/**
 * The looks Auto may choose from: every one the couple have not left
 * out, and the photo wall's only once the album holds `MIN_ALBUM_PHOTOS`.
 * Leaving out all of them would leave Auto nothing to show, which the
 * planner refuses; should a stored list say so anyway, Auto uses them all.
 */
export function autoPool(excluded: readonly AutoExclusion[] = [], albumSize = 0): LookRef[] {
  const shown = LOOK_REFS.filter((ref) => backdropOf(ref) !== "photos" || albumSize >= MIN_ALBUM_PHOTOS);
  const pool = shown.filter((ref) => !isLeftOut(ref, excluded));
  return pool.length > 0 ? pool : shown;
}

/**
 * The looks out of `looks` that suit a song at `bpm`: all of them when
 * the tempo is not known, and all of them too when none suits it - a
 * look of the wrong mood beats showing the same one all night.
 */
function suited(looks: readonly LookRef[], bpm: number | null): LookRef[] {
  if (bpm === null || !Number.isFinite(bpm) || bpm <= 0) return [...looks];
  const mood: Mood = bpm < CALM_BELOW_BPM ? "calm" : "lively";
  const fit = looks.filter((ref) => {
    const { look } = splitLook(ref);
    return look.mood === mood || look.mood === "any";
  });
  return fit.length > 0 ? fit : [...looks];
}

/** The looks Auto chooses from for a song at `bpm`, out of those it is allowed (`autoPool`). */
export function looksFor(bpm: number | null, albumSize: number, excluded: readonly AutoExclusion[] = []): LookRef[] {
  return suited(autoPool(excluded, albumSize), bpm);
}

/**
 * The look to show.
 *
 * A look chosen by hand is shown whatever plays, and a backdrop chosen
 * by hand wears one of its looks per song - one its tempo suits, never
 * the look it wore for the song before, its room's between songs. Left
 * out of Auto or not: leaving one out is about what Auto picks. Except
 * the photo wall with no photographs to put on it, which is the
 * starfield until the first one arrives.
 *
 * On Auto, nothing on air is the starfield - the room before the dancing
 * and between songs - unless it has been left out, when the look already
 * up stays up. A song gets a backdrop with a look its tempo suits, and
 * then one of those looks, each by a hash of the song's key. The backdrop
 * is chosen first, not the look: choosing among looks would show the
 * backdrops with eight presets eight times as often as Satin. It passes
 * over the backdrop shown before, so two songs in a row never look alike
 * - a tunnel and the same tunnel in other colours would.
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
  /** The look showing until now, or null. */
  previous: LookRef | null;
  /** How many photographs the photo wall has to show. */
  albumSize: number;
  /** What the couple left out of Auto (`parseAutoExcluded`). */
  excluded?: readonly AutoExclusion[];
}): LookRef {
  const starfield = roomLook("starfield");
  if (choice !== "auto") {
    const backdrop = isLookRef(choice) ? backdropOf(choice) : choice;
    if (backdrop === "photos" && albumSize === 0) return starfield;
    if (isLookRef(choice)) return choice;
    if (songKey === null) return roomLook(choice);
    const looks = suited(looksOf(choice), bpm);
    const fresh = looks.length > 1 ? looks.filter((ref) => ref !== previous) : looks;
    return fresh[hash(songKey) % fresh.length];
  }

  if (songKey === null) {
    const pool = autoPool(excluded, albumSize);
    if (pool.includes(starfield)) return starfield;
    // The starfield in another of its looks, if only its room's is left out.
    const stars = pool.filter((ref) => backdropOf(ref) === "starfield");
    if (stars.length > 0) return previous !== null && stars.includes(previous) ? previous : stars[0];
    if (previous !== null && pool.includes(previous)) return previous;
    return pool[0];
  }

  const looks = looksFor(bpm, albumSize, excluded);
  const backdrops = [...new Set(looks.map(backdropOf))];
  const before = previous === null ? null : backdropOf(previous);
  const fresh = backdrops.length > 1 ? backdrops.filter((backdrop) => backdrop !== before) : backdrops;
  const backdrop = fresh[hash(songKey) % fresh.length];
  const its = looks.filter((ref) => backdropOf(ref) === backdrop);
  return its[hash(`${songKey}|${backdrop}`) % its.length];
}
