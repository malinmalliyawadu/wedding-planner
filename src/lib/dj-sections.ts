import { PHRASE_BARS, approach } from "./dj-screen";

/**
 * The parts of a song, as djay names them, and what each one does to the
 * lyrics screen's backdrop. Pure and tested; the screen's frame loop
 * (`screen-view.tsx`) calls it once a frame.
 *
 * djay 6 analyses every track it loads into sections - the strip of
 * coloured blocks along each deck's waveform - and reports the one
 * playing and the one coming next over OSC, as
 * `/djay/turntableN/playback/segment/type` and `.../upcomingType`. They
 * are sent only when the section changes, which lands on the bar line,
 * and they arrive as the strip's own words: "Drop", "Pre-Chorus". A
 * narrow block on the strip shows its length in bars instead of its
 * name ("8"), but OSC still names it. Measured on djay 6.0.2 against
 * an Apple Music stream, so a streamed song has sections too.
 *
 * What the screen takes from them is the shape of the song, never a
 * label on the projector: a drop lands harder than a verse, a breakdown
 * lets the backdrop fall away rather than bursting, and the bars before
 * a drop wind it up.
 *
 * While djay names sections, they are the only kicks: the eight-bar
 * phrase count (`phraseBegins`) is for a song it has not analysed. The
 * two cannot share the bar line. A section is usually a whole number of
 * phrases, so its last phrase ends on the next one's first bar, and the
 * screen runs on to that bar by itself a moment before the laptop's
 * frame says the section changed: the phrase would burst first and the
 * section on top of it, or burst into a breakdown, which no counting of
 * phrases avoids. djay's own boundaries are the better phrases anyway -
 * its bar count starts wherever its grid does, and every section of
 * Clarity began on a bar eight did not divide.
 */

/** Every section djay's analysis can name, in the spelling OSC sends. */
export const SECTIONS = [
  "Intro",
  "Verse",
  "Pre-Chorus",
  "Chorus",
  "Buildup",
  "Drop",
  "Breakdown",
  "Break",
  "Bridge",
  "Instrumental",
  "Main",
  "Outro",
] as const;
export type Section = (typeof SECTIONS)[number];

const squash = (name: string) => name.toLowerCase().replace(/[^a-z]/g, "");
const BY_SQUASHED = new Map<string, Section>(SECTIONS.map((name) => [squash(name), name]));

/**
 * A section as djay named it, or null for nothing or a name not in the
 * list. Forgiving about case, spaces and hyphens ("Build up", "prechorus")
 * in case another version spells them differently; a number, which djay
 * keeps the type as internally, is not a name.
 */
export function parseSection(raw: string | number | null | undefined): Section | null {
  if (typeof raw !== "string") return null;
  return BY_SQUASHED.get(squash(raw)) ?? null;
}

/**
 * How hard the backdrop surges as each section begins, on the `kick`
 * scale (0 to about 1.6). The drop is the top of it, as it is the top of
 * the song. The quiet ones are 0, deliberately: a breakdown is the music
 * falling away, and a burst there is the backdrop contradicting the room.
 */
export const SECTION_KICK: Record<Section, number> = {
  Drop: 1.6,
  Chorus: 1.2,
  Verse: 0.8,
  "Pre-Chorus": 0.8,
  Main: 0.8,
  Instrumental: 0.8,
  Buildup: 0.6,
  Bridge: 0.6,
  Intro: 0,
  Breakdown: 0,
  Break: 0,
  Outro: 0,
};

/** A change to a section this module has no name for: the burst every change got before sections were read. */
export const UNKNOWN_SECTION_KICK = 1.1;

/**
 * How fast the backdrop moves through each section, as a multiple of its
 * pace (`drivePace`). Pace, never brightness: the couple found light
 * pulsing with the music too much, and the words have to stay readable
 * over a drop. 1 is how it moved before sections were read.
 */
export const SECTION_ENERGY: Record<Section, number> = {
  Drop: 1.3,
  Chorus: 1.15,
  "Pre-Chorus": 1,
  Main: 1,
  Instrumental: 1,
  Buildup: 1,
  Verse: 0.95,
  Intro: 0.85,
  Bridge: 0.85,
  Outro: 0.85,
  Break: 0.75,
  Breakdown: 0.7,
};

/** Where a build winds up to by the time the drop is due. */
export const BUILD_PEAK = 1.25;
/**
 * Bars over which a build winds up. djay does not say how long a section
 * is, only what comes next, so the climb is timed rather than fitted: a
 * build is eight bars more often than not, a longer one holds at the top,
 * and a shorter one is cut off by the drop's own kick, which is the
 * point it was building to.
 */
export const BUILD_BARS = 8;

/** How quickly the pace follows a section: up fast, so a drop arrives with its kick, and down slowly, so a breakdown settles. */
export const ENERGY_RISE_TAU_MS = 300;
export const ENERGY_FALL_TAU_MS = 2500;

/** The section a deck is in, as the screen follows it. */
export type SectionState = {
  deck: number;
  /** As djay sent it, so a name this module does not know still counts as a change. */
  raw: string | number;
  section: Section | null;
  upcoming: Section | null;
  /** The bar it began on, or the first bar seen in it when the screen came in part way. */
  startBar: number | null;
};

/** One frame's reading of the deck on air, or null when nothing is playing or djay has no sections for it. */
export type SectionReading = {
  deck: number;
  segment: string | number | null;
  upcoming: string | number | null;
  bar: number | null;
};

/**
 * The most bars a new section is held back for. A frame naming one
 * arrives a moment after djay starts it, and the screen draws the song
 * `screen_delay_ms` behind djay - at most 2.5 seconds, which is under two
 * bars at any tempo a dance floor plays. Anything further off is not a
 * section waiting for its downbeat but a stale `segmentBar` (a jump back
 * through the song, say), and is let through at once.
 */
export const HOLD_MAX_BARS = 2;

/**
 * The reading as the room hears it. `fresh` is this frame's, with `bar`
 * the bar being drawn; `beganOn` is the bar the bridge saw its section
 * begin on (`segmentBar`), and `shown` is what this returned last frame.
 * A new section is held back - the last one's names, today's bar - until
 * the bar it began on comes round on screen, so with a sound delay set
 * its kick and its pace land on the downbeat the room hears rather than
 * the one djay played. With none, the frame arrives a moment after its
 * downbeat has been drawn and nothing is held.
 */
export function asHeard(
  shown: SectionReading | null,
  fresh: SectionReading | null,
  beganOn: number | null,
): SectionReading | null {
  if (fresh === null || shown === null || shown.deck !== fresh.deck || shown.segment === fresh.segment) return fresh;
  if (beganOn === null || fresh.bar === null || fresh.bar >= beganOn || beganOn - fresh.bar > HOLD_MAX_BARS) {
    return fresh;
  }
  return { ...shown, bar: fresh.bar };
}

/**
 * The section after this frame, and the kick it starts with, if any.
 * Only a change within one deck kicks: a different deck is the handover
 * to the next song, which the screen fades rather than bursts, and the
 * first reading is the screen arriving part way through, not the song
 * changing. Null `kick` means no change, so the caller's phrase kick
 * stands; a number, even 0, is the section's word on this frame.
 */
export function followSection(
  previous: SectionState | null,
  reading: SectionReading | null,
): { state: SectionState | null; kick: number | null } {
  if (reading === null || reading.segment === null) return { state: null, kick: null };
  const section = parseSection(reading.segment);
  const upcoming = parseSection(reading.upcoming);
  if (previous === null || previous.deck !== reading.deck) {
    return { state: { deck: reading.deck, raw: reading.segment, section, upcoming, startBar: reading.bar }, kick: null };
  }
  if (previous.raw === reading.segment) {
    const startBar = previous.startBar ?? reading.bar;
    if (previous.upcoming === upcoming && previous.startBar === startBar) return { state: previous, kick: null };
    return { state: { ...previous, upcoming, startBar }, kick: null };
  }
  return {
    state: { deck: reading.deck, raw: reading.segment, section, upcoming, startBar: reading.bar },
    kick: section === null ? UNKNOWN_SECTION_KICK : SECTION_KICK[section],
  };
}

/**
 * The pace the backdrop should be heading for in `state` at `bar`: the
 * section's own, or climbing towards `BUILD_PEAK` through a build, and
 * through anything else whose next section is the drop - in a lot of
 * dance music the build is the breakdown's second half, and djay calls
 * the whole of it a breakdown. 1 with no section, which is the backdrop
 * as it was before sections were read.
 */
export function sectionEnergy(state: SectionState | null, bar: number | null): number {
  if (state === null || state.section === null) return 1;
  const base = SECTION_ENERGY[state.section];
  const progress = buildProgress(state, bar);
  return progress === null ? base : base + (BUILD_PEAK - base) * progress;
}

/**
 * How far through its wind-up a build is, 0 to 1 over `BUILD_BARS`, or
 * null when `state` is not building towards a drop. Shared by the pace
 * and the beat, so the two climb together.
 */
function buildProgress(state: SectionState, bar: number | null): number | null {
  const building = state.section !== "Drop" && (state.section === "Buildup" || state.upcoming === "Drop");
  if (!building) return null;
  const into = bar === null || state.startBar === null ? 0 : bar - state.startBar;
  return Math.min(1, Math.max(0, into / BUILD_BARS));
}

/**
 * How hard each beat pushes the backdrop in each section, 0 to 1: the
 * share of a full beat push (`pulse` in `music-drive.ts`) the section
 * gets. The beat is movement, never light - the couple found light
 * pulsing with the music too much - so this is how far the picture
 * lurches on the beat, not how much it flashes.
 *
 * A drop hits on every beat; a verse nods along; a breakdown, a break
 * and the ends of the song have none, because the kick drum has usually
 * gone with them and a picture stepping to a beat nobody can hear is a
 * metronome, not the music.
 */
export const SECTION_BEAT: Record<Section, number> = {
  Drop: 1,
  Chorus: 0.8,
  Buildup: 0.7,
  Main: 0.65,
  Instrumental: 0.6,
  "Pre-Chorus": 0.55,
  Verse: 0.45,
  Bridge: 0.35,
  Intro: 0.3,
  Outro: 0.3,
  Breakdown: 0,
  Break: 0,
};

/** The beat's share in a song djay has not analysed, or a section this module has no name for: middling, since nothing says otherwise. */
export const UNKNOWN_SECTION_BEAT = 0.5;

/**
 * The beat's share of a full push in `state` at `bar` (`SECTION_BEAT`).
 * Through a build it climbs from the section's own to the Buildup's, on
 * the same bars as the pace, so a breakdown that turns into the build
 * finds its beat again as it winds up.
 */
export function sectionBeat(state: SectionState | null, bar: number | null): number {
  if (state === null || state.section === null) return UNKNOWN_SECTION_BEAT;
  const base = SECTION_BEAT[state.section];
  const progress = buildProgress(state, bar);
  const peak = Math.max(base, SECTION_BEAT.Buildup);
  return progress === null ? base : base + (peak - base) * progress;
}

/*
 * The drop.
 *
 * The moment a dance floor waits for is a build that holds its breath
 * and then lets go, so the screen does both: the backdrop draws in and
 * almost stops over the last bar before the drop, and the drop sends it
 * off harder than anything else in the song and keeps it there for a few
 * bars rather than one frame.
 *
 * djay says a drop is next (`upcomingType`) but not when. It does say
 * which bar the build began on, and a section is whole phrases long, so
 * the drop is due on the next eight-bar line counted from there. When
 * that guess is wrong - a sixteen-bar build - the backdrop draws in at
 * its midpoint and carries on, which reads as the fill a build usually
 * has there. With a sound delay set, the frame naming the drop arrives
 * before its bar is drawn, and then the drop's bar is known exactly.
 */

/** Bars over which the backdrop draws in before a drop. */
export const HOLD_BARS = 1;

/**
 * How held the backdrop is before a drop, 0 to 1: 0 until `HOLD_BARS`
 * before it, then rising to 1 on its downbeat, eased in so the stillness
 * gathers rather than switching on. `strength` is the planner's dial
 * (`dropPercent` / 100): below 1 the hold is shallower, above it the
 * backdrop falls fully still sooner and stays still for longer. `position` is the bar being drawn
 * with its place in the bar (bar + barPhase/4). `start` is the bar the
 * section being drawn began on, as the bridge saw it; `dropAt` is the
 * drop's own bar when a frame has already named it. 0 whenever `state`
 * is not building towards a drop, or nothing says where its phrase ends.
 */
export function dropHold(
  state: SectionState | null,
  start: number | null,
  dropAt: number | null,
  position: number | null,
  strength = 1,
): number {
  if (state === null || position === null || state.section === "Drop" || state.upcoming !== "Drop") return 0;
  let due: number;
  if (dropAt !== null) due = dropAt;
  else if (start !== null && position >= start) due = start + PHRASE_BARS * (Math.floor((Math.floor(position) - start) / PHRASE_BARS) + 1);
  else return 0;
  const left = due - position;
  if (left <= 0 || left > HOLD_BARS) return 0;
  return Math.min(1, Math.max(0, strength) * (1 - left / HOLD_BARS) ** 2);
}

/**
 * Where the pace leaps to as the drop lands, from the section's 1.3, and
 * falls back from at `ENERGY_FALL_TAU_MS` - most of the way in four bars
 * at a dance tempo, so the drop carries on surging after its first beat.
 */
export const DROP_SURGE = 1.9;

/**
 * The pace once a section's first frame has been read: a drop leaps to
 * `DROP_SURGE`, and anything else carries on easing. `strength` is the
 * planner's dial (`dropPercent` / 100), scaling how far above the drop's
 * own pace the leap goes: 0 is no leap at all, 2 twice as far.
 */
export function energyOnSection(energy: number, kicked: Section | null, strength = 1): number {
  if (kicked !== "Drop") return energy;
  const own = SECTION_ENERGY.Drop;
  return Math.max(energy, own + (DROP_SURGE - own) * Math.max(0, strength));
}

/** `current` moved towards `target` over `dtMs`: fast going up, slow coming down. */
export function easeEnergy(current: number, target: number, dtMs: number): number {
  return approach(current, target, dtMs, target > current ? ENERGY_RISE_TAU_MS : ENERGY_FALL_TAU_MS);
}
