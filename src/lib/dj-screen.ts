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
  playing: z.boolean(),
  segment: z.union([z.string(), z.number()]).nullable(),
  upcomingSegment: z.union([z.string(), z.number()]).nullable(),
});
export type ScreenDeck = z.infer<typeof deck>;

const song = z.object({ title: z.string(), artist: z.string().nullable() });

const frame = z.object({
  /** Null while djay's OSC is off or silent. */
  decks: z
    .object({ onAir: z.number().int().nullable(), mixing: z.boolean(), decks: z.array(deck) })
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
  if (d?.title) return { title: d.title, artist: d.artist, album: d.album, durationS: d.durationS };
  if (f.song) return { title: f.song.title, artist: f.song.artist, album: null, durationS: null };
  return null;
}

/**
 * The song coming in, while a mix is under way: the playing deck that is
 * not yet on air. Only then - between mixes the idle deck may hold the
 * next song or the last one, and saying "up next" over the last one
 * would be wrong.
 */
export function songComingIn(f: ScreenFrame): ScreenSong | null {
  if (!f.decks?.mixing) return null;
  const d = f.decks.decks.find((other) => other.playing && other.deck !== f.decks!.onAir && other.title);
  return d?.title ? { title: d.title, artist: d.artist, album: d.album, durationS: d.durationS } : null;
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
    .map((d) => ({ title: d.title!, artist: d.artist, album: d.album, durationS: d.durationS }));
}

/**
 * Where a deck is `elapsedMs` after its frame was true: its time in the
 * song, its place in the bar and which bar, run on at the deck's own
 * speed if it is playing and held if it is not. Frames come only a few
 * times a second, and between changes only as a re-sync, so this is what
 * the screen keeps time by - drawing at its own rate, and never showing
 * a late frame as a stall.
 */
export function runOn(
  d: ScreenDeck,
  elapsedMs: number,
): { timeS: number | null; barPhase: number | null; bar: number | null } {
  const step = d.playing ? Math.max(0, elapsedMs) / 1000 : 0;
  const timeS = d.timeS === null ? null : d.timeS + step * d.rate;
  if (d.barPhase === null || d.bpm === null) return { timeS, barPhase: d.barPhase, bar: d.bar };
  // bpm is the playing tempo, so beats go by at bpm/60 a second of wall time.
  const beats = d.barPhase + (step * d.bpm) / 60;
  return { timeS, barPhase: beats % 4, bar: d.bar === null ? null : d.bar + Math.floor(beats / 4) };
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
 */
export const PHRASE_BARS = 8;

/** Whether `bar` starts a phrase that `previous` was not already in. */
export function phraseBegins(previous: number | null, bar: number | null): boolean {
  if (previous === null || bar === null || bar === previous) return false;
  return bar > previous && bar % PHRASE_BARS === 0;
}
