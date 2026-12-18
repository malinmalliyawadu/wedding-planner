import { z } from "zod";
import { lineIndexAt, type LyricLine } from "./lyrics";

/**
 * The lyrics screen's arithmetic: reading a frame from the bridge,
 * running it on between frames, and turning it into what is drawn.
 * Pure and tested; the page (`/wall/screen`) is the drawing.
 *
 * A frame is `bridge/dj/screen.mjs`'s: djay's decks as its OSC reports
 * them (`osc.mjs`, `screen()`), and the song the bridge last told the
 * app was on air. The bridge sends it to the app, stamped with when it
 * was true in the app's clock, and the screen - on another device, since
 * djay needs the DJ laptop's focus - reads it back from there
 * (`dj-screen-relay.ts`). The shapes here are that file's, written down
 * again because the bridge is a separate program with no types to share.
 */

const deck = z.object({
  deck: z.number().int(),
  title: z.string().nullable(),
  artist: z.string().nullable(),
  album: z.string().nullable(),
  durationS: z.number().nullable(),
  timeS: z.number().nullable(),
  rate: z.number().positive(),
  bpm: z.number().positive().nullable(),
  barPhase: z.number().nullable(),
  bar: z.number().nullable(),
  meterDb: z.number().nullable(),
  /**
   * The meter averaged over a second or so (`LOUDNESS_TAU_MS` in osc.mjs):
   * how hard the music is going, where `meterDb` is a single reading that
   * swings about 5 dB inside every beat. Null from a bridge that predates
   * it, and the screen falls back to the meter.
   */
  loudnessDb: z.number().nullable().default(null),
  playing: z.boolean(),
  segment: z.union([z.string(), z.number()]).nullable(),
  /** The bar the part of the song playing began on; null until djay has named a part, or from an older bridge. */
  segmentBar: z.number().nullable().default(null),
  upcomingSegment: z.union([z.string(), z.number()]).nullable(),
});
export type ScreenDeck = z.infer<typeof deck>;

const song = z.object({ title: z.string(), artist: z.string().nullable() });

const frame = z.object({
  /** Null while djay's OSC is off or silent. */
  decks: z
    .object({
      onAir: z.number().int().nullable(),
      mixing: z.boolean(),
      /**
       * djay's crossfader, 0 (deck 1) to 1 (deck 2); null until djay has
       * sent it. Defaults to null so a bridge from before it was sent
       * still reads, and the screen hands over the old way.
       */
      crossfader: z.number().min(0).max(1).nullable().default(null),
      decks: z.array(deck),
    })
    .nullable(),
  /** What the bridge last told the app was on air, from whichever source said. */
  song: song.nullable(),
});
export type ScreenFrame = z.infer<typeof frame>;

/** A frame from the feed, or null when it is not one. */
export function parseScreenFrame(json: unknown): ScreenFrame | null {
  const parsed = frame.safeParse(json);
  return parsed.success ? parsed.data : null;
}

const answer = z.object({
  /** The app's clock as it answered, for `clockSample`. */
  now: z.number(),
  /** When the frame was true, in the app's clock. */
  at: z.number().nullable(),
  /** Null while the bridge is not sending. */
  frame: frame.nullable(),
});
export type ScreenAnswer = z.infer<typeof answer>;

/** `/wall/screen/decks`'s answer, or null when it is not one (a sign-in page, say). */
export function parseScreenAnswer(json: unknown): ScreenAnswer | null {
  const parsed = answer.safeParse(json);
  return parsed.success ? parsed.data : null;
}

/**
 * One round trip to the app, as a reading of how far this device's clock
 * is from the app's. The app said `serverNow` somewhere between sending
 * and receiving; taking the middle is wrong by at most half the round
 * trip, so a quick trip is a good reading and a slow one a poor one.
 */
export type ClockSample = { offsetMs: number; rttMs: number };

export function clockSample(sentAt: number, receivedAt: number, serverNow: number): ClockSample {
  return { offsetMs: serverNow - (sentAt + receivedAt) / 2, rttMs: Math.max(0, receivedAt - sentAt) };
}

/**
 * How many recent readings to choose from. Few enough that a clock
 * drifting through the night is followed - a laptop's can wander a
 * tenth of a second in an hour - and enough that one of them caught the
 * wifi quiet.
 */
export const CLOCK_SAMPLES = 30;

/** The readings to keep after `sample`: the newest `CLOCK_SAMPLES`. */
export function addClockSample(samples: readonly ClockSample[], sample: ClockSample): ClockSample[] {
  return [...samples, sample].slice(-CLOCK_SAMPLES);
}

/**
 * The app's clock less this device's, from the quickest recent round
 * trip; null before the first. Added to `Date.now()` it gives the app's
 * time, which is the clock frames are stamped in - so how long a frame
 * took to cross the marquee's wifi does not put the words late.
 */
export function clockOffset(samples: readonly ClockSample[]): number | null {
  let best: ClockSample | null = null;
  for (const sample of samples) if (best === null || sample.rttMs < best.rttMs) best = sample;
  return best === null ? null : best.offsetMs;
}

export type ScreenSong = {
  title: string;
  artist: string | null;
  album: string | null;
  durationS: number | null;
};

/** One key per song, for caching lyrics and noticing a change. */
export function screenSongKey(s: ScreenSong): string {
  return `${s.title}\u0000${s.artist ?? ""}\u0000${s.durationS === null ? "" : Math.round(s.durationS)}`;
}

/** The deck on air, if djay says which. */
export function onAirDeck(f: ScreenFrame): ScreenDeck | null {
  if (!f.decks || f.decks.onAir === null) return null;
  return f.decks.decks.find((d) => d.deck === f.decks!.onAir) ?? null;
}

/**
 * The song on air. djay names a deck's song only when it loads, so for
 * a song already playing when the bridge started the deck is untitled,
 * and the title is the one the bridge reported to the app (from macOS
 * Now Playing) - with no length, since only djay knows that.
 */
export function songOnAir(f: ScreenFrame): ScreenSong | null {
  const d = onAirDeck(f);
  if (d?.title) return songOfDeck({ ...d, title: d.title });
  if (f.song) return { title: f.song.title, artist: f.song.artist, album: null, durationS: null };
  return null;
}

function songOfDeck(d: ScreenDeck & { title: string }): ScreenSong {
  return { title: d.title, artist: d.artist, album: d.album, durationS: d.durationS };
}

/**
 * The two decks of a mix under way, the one going out and the one coming
 * in; null between mixes. Which is which is told from the songs, not the
 * crossfader, because the bridge's "on air" swaps over at halfway and
 * says nothing about direction: the deck going out is nearer the end of
 * its song, and failing lengths, further into it. Automix brings the next
 * song in from its start over the last twenty seconds of this one.
 */
export function mixDecks(f: ScreenFrame): { out: ScreenDeck; into: ScreenDeck } | null {
  if (!f.decks?.mixing) return null;
  const going = f.decks.decks.filter((d) => d.playing);
  if (going.length !== 2) return null;
  const [a, b] = going;
  const left = (d: ScreenDeck) => (d.durationS !== null && d.timeS !== null ? d.durationS - d.timeS : null);
  const la = left(a);
  const lb = left(b);
  const aOut = la !== null && lb !== null ? la <= lb : (a.timeS ?? 0) >= (b.timeS ?? 0);
  return aOut ? { out: a, into: b } : { out: b, into: a };
}

/**
 * The song coming in, while a mix is under way and until it is on air.
 * Only then - between mixes the idle deck may hold the next song or the
 * last one, and saying "up next" over the last one would be wrong; and
 * once the mix has handed over, the other deck still playing is the song
 * going *out*.
 */
export function songComingIn(f: ScreenFrame): ScreenSong | null {
  const mix = mixDecks(f);
  if (!mix || mix.into.deck === f.decks?.onAir || !mix.into.title) return null;
  return songOfDeck({ ...mix.into, title: mix.into.title });
}

/**
 * The deck playing `song`: the one on air if it is, else whichever deck
 * holds it, else the one on air. The screen keeps drawing the song going
 * out for a moment after the bridge has handed over, and its words must
 * keep that song's time, not the next one's.
 */
export function deckFor(f: ScreenFrame, song: ScreenSong | null): ScreenDeck | null {
  const air = onAirDeck(f);
  if (!song || !f.decks) return air;
  const key = screenSongKey(song);
  const holds = (d: ScreenDeck) => d.title !== null && screenSongKey(songOfDeck({ ...d, title: d.title })) === key;
  if (air && holds(air)) return air;
  return f.decks.decks.find(holds) ?? air;
}

/**
 * Every titled song on a deck that is not on air: what to fetch lyrics
 * for ahead of time. Automix loads its next pick the moment a deck comes
 * free, so the lyrics are usually there a whole song early.
 */
export function songsWaiting(f: ScreenFrame): ScreenSong[] {
  if (!f.decks) return [];
  return f.decks.decks
    .filter((d) => d.deck !== f.decks!.onAir && d.title)
    .map((d) => songOfDeck({ ...d, title: d.title! }));
}

/**
 * Where a deck is `elapsedMs` after its frame was true: its time in the
 * song, its place in the bar and which bar, run on at the deck's own
 * speed if it is playing and held if it is not. Frames come only a few
 * times a second, and between changes only as a re-sync, so this is what
 * the screen keeps time by - drawing at its own rate, and never showing
 * a late frame as a stall.
 *
 * `elapsedMs` may be negative - a moment before the frame - which is how
 * the screen allows for a room that hears the music later than djay plays
 * it (`SOUND_DELAY_MAX_MS`): it draws where the song was that long ago.
 */
export function runOn(
  d: ScreenDeck,
  elapsedMs: number,
): { timeS: number | null; barPhase: number | null; bar: number | null } {
  const step = d.playing ? elapsedMs / 1000 : 0;
  const timeS = d.timeS === null ? null : d.timeS + step * d.rate;
  if (d.barPhase === null || d.bpm === null) return { timeS, barPhase: d.barPhase, bar: d.bar };
  // bpm is the playing tempo, so beats go by at bpm/60 a second of wall time.
  const beats = d.barPhase + (step * d.bpm) / 60;
  const barPhase = ((beats % 4) + 4) % 4;
  return { timeS, barPhase, bar: d.bar === null ? null : d.bar + Math.floor(beats / 4) };
}

/*
 * The sound delay: how much later the room hears the music than djay
 * says it plays it, set in the planner and applied to everything the
 * screen times by the song - the words, the beat, the surges.
 *
 * djay's positions are its own playhead, measured to within about ten
 * milliseconds. Between that and the room are the speakers - a wired PA
 * adds next to nothing, Bluetooth about a fifth of a second, AirPlay about
 * two - and the projector, which shows every picture late by tens of
 * milliseconds and pulls the other way. Neither can be measured from
 * here, so it is tuned by eye against a flash on every beat
 * (`beatTest`). Negative is the projector being the later of the two.
 */
export const SOUND_DELAY_MIN_MS = -500;
export const SOUND_DELAY_MAX_MS = 2500;

const settings = z.object({
  delayMs: z.number().int().min(SOUND_DELAY_MIN_MS).max(SOUND_DELAY_MAX_MS).catch(0),
  beatTest: z.boolean().catch(false),
});
export type ScreenSettings = z.infer<typeof settings>;

/** The planner's settings for the screen as `/wall/screen/decks` sends them, with the defaults for anything missing. */
export function parseScreenSettings(json: unknown): ScreenSettings {
  const parsed = settings.safeParse(json && typeof json === "object" ? json : {});
  return parsed.success ? parsed.data : { delayMs: 0, beatTest: false };
}

/**
 * A difference between where the screen had run a song on to and where a
 * new frame puts it, at most this large, is the two clocks' wobble and is
 * eased out. Anything larger is the DJ seeking, and is shown at once.
 */
export const EASE_MAX_S = 0.4;
/**
 * How long a wobble takes to ease out. Longer than `EASE_MAX_S`, so the
 * time shown always goes forward while the song does: a line already up
 * never drops back to the one before because a frame arrived a few
 * hundredths of a second behind the last.
 */
export const EASE_MS = 800;

/** What to add to a frame's run-on time while a wobble eases out. */
export type Easing = { offsetS: number; fromMs: number };
export const NO_EASING: Easing = { offsetS: 0, fromMs: 0 };

/** How much of `easing` is left at `nowMs`, in song seconds. */
export function easingAt(easing: Easing, nowMs: number): number {
  const left = 1 - (nowMs - easing.fromMs) / EASE_MS;
  return left <= 0 ? 0 : easing.offsetS * Math.min(1, left);
}

/**
 * The easing to start when a new frame puts the song at `freshS` while
 * the screen was showing `shownS`. Only for the same song playing on, on
 * the same deck: a new song, a start or a stop is shown as it is.
 */
export function easeInto(shownS: number | null, freshS: number | null, nowMs: number, samePlay: boolean): Easing {
  if (!samePlay || shownS === null || freshS === null) return NO_EASING;
  const offsetS = shownS - freshS;
  return Math.abs(offsetS) <= EASE_MAX_S ? { offsetS, fromMs: nowMs } : NO_EASING;
}

/** Whether two frames are the same song playing on, on the same deck: what `easeInto` asks. */
export function samePlay(a: ScreenFrame, b: ScreenFrame): boolean {
  const x = onAirDeck(a);
  const y = onAirDeck(b);
  return Boolean(
    x && y && x.deck === y.deck && x.playing && y.playing && x.title === y.title && x.artist === y.artist,
  );
}

/**
 * How early a line comes up, ahead of its first word. LRC times the
 * singing; a room reading off a screen needs a beat to have read it.
 */
export const LEAD_MS = 300;

/**
 * How long a line stays up with nothing after it. LRC times when a line
 * starts and never when it ends, so the last line before a long
 * instrumental would otherwise sit on the screen through the whole
 * break.
 */
export const LINGER_MS = 7000;

/** How far ahead the next line is shown, dimmed, when nothing is being sung. */
export const PREVIEW_MS = 5000;

export type LyricView = {
  /** The line being sung, or the gap before the next: -1 before the first. */
  index: number;
  /** Whether that line is still up (not a gap, and not lingering past its time). */
  current: boolean;
  /** Whether the next line is close enough to show, dimmed. */
  upcoming: boolean;
};

/**
 * What the lyrics should show at `timeS` into the song. When neither the
 * line nor the next is up, the screen shows the song instead - its
 * cover and title - which is what an intro, a long break or an outro
 * wants.
 */
export function lyricView(lines: readonly LyricLine[], timeS: number): LyricView {
  const ms = timeS * 1000 + LEAD_MS;
  const index = lineIndexAt(lines, ms);
  const line = index >= 0 ? lines[index] : undefined;
  const next = lines[index + 1];
  const untilNext = next ? next.atMs - ms : Infinity;
  const current = Boolean(line && line.text !== "" && (ms - line.atMs < LINGER_MS || untilNext <= PREVIEW_MS));
  const upcoming = Boolean(next && next.text !== "" && untilNext <= PREVIEW_MS);
  return { index, current, upcoming };
}

/**
 * The deck's meter, 0 to 1. djay sends dBFS: about -5 at full tilt,
 * -300 when the deck is silent. The bottom of the scale is where a quiet
 * intro sits, so anything under it reads as stillness rather than a
 * flicker.
 */
const FLOOR_DB = -36;
const CEILING_DB = -4;
export function levelFromDb(db: number | null): number {
  if (db === null || !Number.isFinite(db)) return 0;
  return Math.min(1, Math.max(0, (db - FLOOR_DB) / (CEILING_DB - FLOOR_DB)));
}

/**
 * The flash on each beat: 1 on the beat, falling away quickly through
 * it. Cubic, so it reads as a hit rather than a pulse.
 */
export function beatFlash(barPhase: number | null): number {
  if (barPhase === null) return 0;
  const through = barPhase - Math.floor(barPhase);
  return (1 - through) ** 3;
}

/**
 * Bars between surges of the starfield: a phrase. Dance music is built
 * in eight-bar phrases on djay's grid, so the starfield leaps when the
 * music does rather than on a timer.
 *
 * Counted from where the part of the song playing began (`segmentBar`),
 * never from bar 0. The song is not obliged to start a phrase on its
 * first bar: in the one measured, the parts began on bars 22, 30 and 38,
 * and counting from 0 put every surge two bars into a phrase. With no part
 * named yet - a song already playing when the bridge started - there is
 * nothing to count from, and no surge rather than a wrong one.
 */
export const PHRASE_BARS = 8;

/**
 * Whether `bar` starts a phrase that `previous` was not already in,
 * counting from the part that began on `sectionBar`. The part's own first
 * bar is not one: its arrival is a surge of its own.
 */
export function phraseBegins(previous: number | null, bar: number | null, sectionBar: number | null): boolean {
  if (previous === null || bar === null || sectionBar === null || bar <= previous) return false;
  return bar > sectionBar && (bar - sectionBar) % PHRASE_BARS === 0;
}

/*
 * The surges: the backdrop's leap at the top of a phrase, and a bigger one
 * as a new part of the song begins, both on the downbeat as the room hears
 * it. Worked out a frame at a time from what the screen is drawing, so a
 * sound delay moves them with everything else.
 *
 * The frame naming a new part arrives a moment after djay starts it. With
 * a sound delay longer than that, the part waits (`due`) for its downbeat
 * to come round on screen; with none, the downbeat has already been drawn,
 * the phrase's surge has landed on it, and the part adds nothing - one
 * downbeat gets one surge. Unknown to known counts as a new part, since
 * the bridge only learns where a part began as it begins; the first frame
 * the screen sees does not, or every page load would open with a burst.
 */
export type Surges = {
  lastBar: number | null;
  lastSection: { deck: number; bar: number | null } | null;
  due: number | null;
  surgedAt: { deck: number; bar: number } | null;
};
export const NO_SURGES: Surges = { lastBar: null, lastSection: null, due: null, surgedAt: null };
/** A new part of the song: the biggest leap there is. */
export const SECTION_SURGE = 1.1;
/** A phrase's surge needs this much music behind it; a quiet intro does not leap. */
export const PHRASE_SURGE_LEVEL = 0.25;

/**
 * The surge for this frame, 0 for none, and what to remember for the
 * next. `deck` is the deck on air while it plays (null otherwise), `bar`
 * the bar being drawn, `sectionBar` where the part it is in began, and
 * `level` how loud it is, 0 to 1.
 */
export function surgeAt(
  state: Surges,
  now: { deck: number | null; bar: number | null; sectionBar: number | null; level: number },
): { state: Surges; kick: number } {
  const section = now.deck === null ? null : { deck: now.deck, bar: now.sectionBar };
  let due = state.due;
  if (!section || section.bar === null || !state.lastSection || section.deck !== state.lastSection.deck) due = null;
  else if (section.bar !== state.lastSection.bar) due = section.bar;
  let kick = 0;
  let surgedAt = state.surgedAt;
  if (section && due !== null && now.bar !== null && now.bar >= due) {
    if (surgedAt?.deck !== section.deck || surgedAt.bar !== due) kick = SECTION_SURGE;
    surgedAt = { deck: section.deck, bar: due };
    due = null;
  } else if (
    section &&
    now.bar !== null &&
    phraseBegins(state.lastBar, now.bar, section.bar) &&
    now.level > PHRASE_SURGE_LEVEL
  ) {
    kick = 0.45 + now.level * 0.5;
    surgedAt = { deck: section.deck, bar: now.bar };
  }
  return { state: { lastBar: now.bar, lastSection: section, due, surgedAt }, kick };
}

/** How loud a deck is, 0 to 1: its averaged loudness, or from an older bridge its last meter reading. */
export function deckLevel(d: ScreenDeck): number {
  return levelFromDb(d.loudnessDb ?? d.meterDb);
}

/*
 * The handover between songs.
 *
 * A mix is about twenty seconds of the crossfader travelling from one
 * deck to the other, and the bridge calls the song coming in "on air"
 * the moment it passes halfway. Swapping the screen at that instant is a
 * cut in the middle of a crossfade. So the screen follows the crossfader
 * instead: the song going out fades as the crossfader nears halfway,
 * the screen is empty but for the backdrop at the handover, and the next
 * song comes up as the crossfader passes it. When the crossfader is not what is mixing, the song
 * on screen fades out before the next one fades in.
 */

/**
 * How near an end the crossfader must sit as a mix begins for it to be
 * the thing doing the mixing. Automix runs it from one end to the other;
 * a DJ mixing on the channel faders leaves it parked in the middle, and
 * reading that as "halfway" would blank the screen for the whole mix.
 */
export const FADER_END = 0.1;

/** Whether a mix that began with the crossfader at `atStart` is led by it. */
export function faderLeads(atStart: number | null): boolean {
  return atStart !== null && (atStart <= FADER_END || atStart >= 1 - FADER_END);
}

/**
 * How far from halfway the crossfader is when the screen is empty, and
 * when the song on it is fully up. A short dip either side of the
 * handover, so the song going out has left before the one coming in
 * takes its place - and short, because a song is loud for most of the
 * crossfader's travel, and a fade spread across all of it drags. On a
 * twenty-second mix: about a second fading out, under a second of
 * backdrop alone, about a second fading in. A quicker mix dips quicker.
 */
export const HANDOVER_GONE = 0.02;
export const HANDOVER_FULL = 0.08;

const smoothstep = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/**
 * How present the song on air is during a mix the crossfader leads: 1
 * fully up, 0 gone. Symmetric about halfway, so it needs no telling which
 * way the mix is going - the song on air is the deck the crossfader is
 * nearer, and the nearer it is, the more present its song.
 */
export function mixPresence(crossfader: number): number {
  return smoothstep(HANDOVER_GONE, HANDOVER_FULL, Math.abs(crossfader - 0.5));
}

/**
 * How loud `deck` is in the room, 0 to 1, by the crossfader: full until
 * it passes halfway away from the deck, then down to nothing at the far
 * end, near enough djay's own curve. Both decks are full at halfway, so
 * the backdrop's pulse carries through the handover rather than dipping
 * or jumping. A deck the crossfader does not reach is always full.
 */
export function deckGain(deck: number, crossfader: number): number {
  const towards = deck === 1 ? 1 - crossfader : deck === 2 ? crossfader : 0.5;
  return Math.min(1, Math.max(0, towards * 2));
}

/**
 * `current` moved towards `target` over `dtMs`, closing all but 1/e of
 * the gap every `tauMs`. Steady whatever the frame rate, and it is what
 * turns a crossfader read four times a second into a fade.
 */
export function approach(current: number, target: number, dtMs: number, tauMs: number): number {
  if (tauMs <= 0 || dtMs <= 0) return dtMs > 0 ? target : current;
  return target + (current - target) * Math.exp(-dtMs / tauMs);
}
