import { HANDOVER_FULL, HANDOVER_GONE, type ScreenDeck, type ScreenFrame } from "@/lib/dj-screen";

/*
 * The handover between songs (see `mixPresence` in dj-screen.ts), as
 * numbers that can be tuned. The song on screen has a presence, 0 to 1,
 * that is its opacity and sets its scale; it follows the crossfader
 * through a mix, and fades out by the clock before the next song when
 * nothing better says how to.
 *
 * `/wall/screen?tune` puts these on sliders over the screen, with a demo
 * mix to try them on (`tune-panel.tsx`). The defaults below are what the
 * screen uses otherwise; tuned values live in that browser only, and only
 * while the page is opened with `?tune`, so a forgotten experiment never
 * reaches the projector on the night.
 */
export type Tuning = {
  /** The crossfader's distance from halfway inside which the screen is empty. */
  gone: number;
  /** The distance beyond which the song is fully up; between the two it fades. */
  full: number;
  /**
   * How quickly the presence follows the crossfader, and fades a new song
   * in: the time to close all but 1/e of the gap. Smooths the bridge's four
   * readings a second into one fade.
   */
  followTauMs: number;
  /** The same for a song fading out because the next is waiting for it to go. */
  leaveTauMs: number;
  /**
   * How long a song that has just arrived rests on its album, fully up,
   * before its words take over - even when they are already being sung.
   * The handover is the one moment the room looks up to see what is on,
   * and the album answers that; then the album flies to the corner as
   * the words come in.
   */
  albumRestMs: number;
  /**
   * The scale the song going out drifts up to as it fades, and the one the
   * song coming in grows from: the room moving forward through one into
   * the next, never one shrinking into the other.
   */
  leaveScale: number;
  arriveScale: number;
};

export const DEFAULT_TUNING: Tuning = {
  gone: HANDOVER_GONE,
  full: HANDOVER_FULL,
  followTauMs: 200,
  leaveTauMs: 110,
  albumRestMs: 1500,
  leaveScale: 1.06,
  arriveScale: 0.94,
};

/** Where `?tune` keeps its values between reloads, in that browser alone. */
export const TUNING_STORAGE_KEY = "dj-screen-tuning";

/** Stored values, over the defaults; anything missing or malformed is the default. */
export function readTuning(stored: string | null): Tuning {
  if (!stored) return DEFAULT_TUNING;
  try {
    const parsed: unknown = JSON.parse(stored);
    if (typeof parsed !== "object" || parsed === null) return DEFAULT_TUNING;
    const out = { ...DEFAULT_TUNING };
    for (const key of Object.keys(DEFAULT_TUNING) as (keyof Tuning)[]) {
      const value = (parsed as Record<string, unknown>)[key];
      if (typeof value === "number" && Number.isFinite(value)) out[key] = value;
    }
    return out;
  } catch {
    return DEFAULT_TUNING;
  }
}

/**
 * A pretend Automix mix for trying the handover without djay: one song
 * finishing on deck 1, the next coming in from its start on deck 2, and
 * the crossfader travelling across - or, with `fader` off, parked in the
 * middle the way a DJ on the channel faders leaves it. Real songs, so the
 * real lyrics and covers come up and the album's rest can be seen against
 * words that are already due.
 */
export type DemoMix = { mixS: number; fader: boolean };

export const DEMO_LEAD_S = 3;
export const DEMO_TAIL_S = 14;

const OUT = { title: "Dancing Queen", artist: "ABBA", album: "Arrival", durationS: 231 };
const IN = { title: "Waterloo", artist: "ABBA", album: "Waterloo", durationS: 168 };
const DEMO_BPM = 100;

export function demoLengthS(demo: DemoMix): number {
  return DEMO_LEAD_S + demo.mixS + DEMO_TAIL_S;
}

/** The decks `elapsedS` into the demo, as the bridge would send them. */
export function demoFrame(demo: DemoMix, elapsedS: number): ScreenFrame {
  const mixEnd = DEMO_LEAD_S + demo.mixS;
  const p = Math.min(1, Math.max(0, (elapsedS - DEMO_LEAD_S) / demo.mixS));
  const crossfader = demo.fader ? p : 0.5;
  const outPlaying = elapsedS < mixEnd;
  const inPlaying = elapsedS >= DEMO_LEAD_S;
  // The song going out ends a second after the mix does.
  const outAt = OUT.durationS - mixEnd - 1 + Math.min(elapsedS, mixEnd);
  const inAt = Math.max(0, elapsedS - DEMO_LEAD_S);
  const deck = (n: number, song: typeof OUT, timeS: number, playing: boolean): ScreenDeck => {
    const beats = (timeS * DEMO_BPM) / 60;
    return {
      deck: n,
      ...song,
      timeS,
      rate: 1,
      bpm: DEMO_BPM,
      barPhase: beats % 4,
      bar: Math.floor(beats / 4),
      meterDb: playing ? -6 - 6 * (beats % 1) : -300,
      playing,
      segment: null,
      upcomingSegment: null,
    };
  };
  const onAir = outPlaying && inPlaying ? (crossfader < 0.5 ? 1 : 2) : outPlaying ? 1 : 2;
  return {
    decks: {
      onAir,
      mixing: outPlaying && inPlaying,
      crossfader,
      decks: [deck(1, OUT, outAt, outPlaying), deck(2, IN, inAt, inPlaying)],
    },
    song: null,
  };
}
