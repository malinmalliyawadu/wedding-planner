import { describe, expect, it } from "vitest";
import {
  EASE_MAX_S,
  EASE_MS,
  NO_EASING,
  easeInto,
  easingAt,
  LEAD_MS,
  LINGER_MS,
  PREVIEW_MS,
  CLOCK_SAMPLES,
  addClockSample,
  beatFlash,
  clockOffset,
  clockSample,
  levelFromDb,
  lyricView,
  parseScreenAnswer,
  parseScreenFrame,
  phraseBegins,
  runOn,
  samePlay,
  screenSongKey,
  songComingIn,
  songOnAir,
  songsWaiting,
  type ScreenDeck,
  type ScreenFrame,
} from "./dj-screen";
import { parseLrc } from "./lyrics";

const deck = (overrides: Partial<ScreenDeck>): ScreenDeck => ({
  deck: 1,
  title: "Dancing Queen",
  artist: "ABBA",
  album: "Arrival",
  durationS: 230,
  timeS: 30,
  rate: 1,
  bpm: 100,
  barPhase: 0,
  bar: 10,
  meterDb: -8,
  playing: true,
  segment: null,
  upcomingSegment: null,
  ...overrides,
});

const frame = (decks: ScreenDeck[], onAir: number | null, extra: Partial<ScreenFrame> = {}): ScreenFrame => ({
  decks: { onAir, mixing: decks.filter((d) => d.playing).length > 1, decks },
  song: null,
  ...extra,
});

describe("parseScreenFrame", () => {
  it("accepts the bridge's frame and refuses anything else", () => {
    const good = frame([deck({})], 1);
    expect(parseScreenFrame(JSON.parse(JSON.stringify(good)))).toEqual(good);
    expect(parseScreenFrame({ decks: null, song: { title: "A", artist: null } })).not.toBeNull();
    expect(parseScreenFrame({ decks: { onAir: 1 } })).toBeNull();
    expect(parseScreenFrame("nope")).toBeNull();
  });
});

describe("which songs", () => {
  it("is the deck on air, with its length", () => {
    expect(songOnAir(frame([deck({}), deck({ deck: 2, title: "Waterloo", playing: false })], 1))).toEqual({
      title: "Dancing Queen",
      artist: "ABBA",
      album: "Arrival",
      durationS: 230,
    });
  });

  it("falls back to the song the bridge reported when the deck has not said", () => {
    const f = frame([deck({ title: null, artist: null })], 1, { song: { title: "Kōwhai", artist: "Ria" } });
    expect(songOnAir(f)).toEqual({ title: "Kōwhai", artist: "Ria", album: null, durationS: null });
    expect(songOnAir({ decks: null, song: { title: "Kōwhai", artist: null } })?.title).toBe("Kōwhai");
    expect(songOnAir({ decks: null, song: null })).toBeNull();
  });

  it("names the song coming in only during a mix", () => {
    const waiting = frame([deck({}), deck({ deck: 2, title: "Waterloo", playing: false })], 1);
    expect(songComingIn(waiting)).toBeNull();
    expect(songsWaiting(waiting).map((s) => s.title)).toEqual(["Waterloo"]);
    const mixing = frame([deck({}), deck({ deck: 2, title: "Waterloo" })], 1);
    expect(songComingIn(mixing)?.title).toBe("Waterloo");
  });

  it("keys a song by what it is, not where it is", () => {
    const a = songOnAir(frame([deck({ durationS: 230.2 })], 1))!;
    const b = songOnAir(frame([deck({ deck: 2, durationS: 229.9 })], 2))!;
    expect(screenSongKey(a)).toBe(screenSongKey(b));
  });
});

describe("runOn", () => {
  it("runs a playing deck on at its own speed, and its bar at its tempo", () => {
    // Two beats a second: 3.5 + 2 is beat 1.5 of the next bar.
    expect(runOn(deck({ timeS: 30, rate: 1.05, barPhase: 3.5, bpm: 120 }), 1000)).toEqual({
      timeS: 31.05,
      barPhase: 1.5,
      bar: 11,
    });
  });

  it("holds a stopped deck where it is", () => {
    expect(runOn(deck({ playing: false, timeS: 30, barPhase: 1 }), 5000)).toEqual({ timeS: 30, barPhase: 1, bar: 10 });
  });

  it("copes with what djay has not said", () => {
    expect(runOn(deck({ timeS: null, barPhase: null }), 100)).toEqual({ timeS: null, barPhase: null, bar: 10 });
    expect(runOn(deck({ bpm: null, barPhase: 2 }), 1000).barPhase).toBe(2);
    expect(runOn(deck({ bar: null, barPhase: 3, bpm: 120 }), 1000).bar).toBeNull();
  });
});

describe("easing a re-sync", () => {
  it("eases out a small difference, and goes on forwards while it does", () => {
    const easing = easeInto(61.2, 61, 1000, true);
    expect(easing).toEqual({ offsetS: expect.closeTo(0.2), fromMs: 1000 });
    expect(easingAt(easing, 1000)).toBeCloseTo(0.2);
    expect(easingAt(easing, 1000 + EASE_MS / 2)).toBeCloseTo(0.1);
    expect(easingAt(easing, 1000 + EASE_MS)).toBe(0);
    // The largest difference eased, behind: shown time is the fresh run-on plus what is left.
    const behind = easeInto(61 + EASE_MAX_S, 61, 0, true);
    let shown = -Infinity;
    for (let ms = 0; ms <= EASE_MS + 100; ms += 10) {
      const now = 61 + ms / 1000 + easingAt(behind, ms);
      expect(now).toBeGreaterThan(shown);
      shown = now;
    }
  });

  it("shows a seek, a new song or a start as it is", () => {
    expect(easeInto(61 + EASE_MAX_S + 0.01, 61, 0, true)).toEqual(NO_EASING);
    expect(easeInto(61.1, 61, 0, false)).toEqual(NO_EASING);
    expect(easeInto(null, 61, 0, true)).toEqual(NO_EASING);
  });

  it("counts only the same song playing on, on the same deck, as one play", () => {
    const at = (over: Partial<ScreenDeck>): ScreenFrame => ({
      decks: { onAir: over.deck ?? 1, mixing: false, decks: [deck(over)] },
      song: null,
    });
    expect(samePlay(at({}), at({ timeS: 31 }))).toBe(true);
    expect(samePlay(at({}), at({ title: "Waterloo" }))).toBe(false);
    expect(samePlay(at({}), at({ playing: false }))).toBe(false);
    expect(samePlay(at({}), at({ deck: 2 }))).toBe(false);
  });
});

describe("lyricView", () => {
  const lines = parseLrc("[00:10.00]One\n[00:12.00]Two\n[00:14.00]\n[00:40.00]Three");
  const at = (ms: number) => (ms - LEAD_MS) / 1000;

  it("shows nothing until the first line is close, then shows it coming", () => {
    expect(lyricView(lines, at(10_000 - PREVIEW_MS - 1))).toEqual({ index: -1, current: false, upcoming: false });
    expect(lyricView(lines, at(10_000 - PREVIEW_MS))).toEqual({ index: -1, current: false, upcoming: true });
  });

  it("comes up a moment before the line is sung", () => {
    expect(lyricView(lines, 10 - LEAD_MS / 1000).index).toBe(0);
    expect(lyricView(lines, at(12_000))).toEqual({ index: 1, current: true, upcoming: false });
  });

  it("is a gap where nothing is sung, until the next line is close", () => {
    expect(lyricView(lines, at(20_000))).toEqual({ index: 2, current: false, upcoming: false });
    expect(lyricView(lines, at(40_000 - PREVIEW_MS))).toEqual({ index: 2, current: false, upcoming: true });
  });

  it("lets the last line go after a while", () => {
    expect(lyricView(lines, at(40_000 + LINGER_MS - 1)).current).toBe(true);
    expect(lyricView(lines, at(40_000 + LINGER_MS)).current).toBe(false);
  });

  it("keeps a long line up while the next is close", () => {
    const slow = parseLrc("[00:10.00]Held\n[00:20.00]Next");
    expect(lyricView(slow, at(10_000 + LINGER_MS + 100))).toEqual({ index: 0, current: true, upcoming: true });
  });
});

describe("the music into the stars", () => {
  it("reads djay's dBFS meter as 0 to 1, silence as nothing", () => {
    expect(levelFromDb(-300)).toBe(0);
    expect(levelFromDb(null)).toBe(0);
    expect(levelFromDb(-4)).toBe(1);
    expect(levelFromDb(0)).toBe(1);
    expect(levelFromDb(-20)).toBeCloseTo(0.5);
  });

  it("flashes on the beat and falls away through it", () => {
    expect(beatFlash(2)).toBe(1);
    expect(beatFlash(2.5)).toBeCloseTo(0.125);
    expect(beatFlash(2.99)).toBeLessThan(0.001);
    expect(beatFlash(null)).toBe(0);
  });

  it("surges at the top of an eight-bar phrase and nowhere else", () => {
    expect(phraseBegins(15, 16)).toBe(true);
    expect(phraseBegins(16, 16)).toBe(false);
    expect(phraseBegins(16, 17)).toBe(false);
    // A jump back to a cue point is not the music arriving somewhere.
    expect(phraseBegins(40, 8)).toBe(false);
    expect(phraseBegins(null, 16)).toBe(false);
  });
});

describe("the app's clock", () => {
  it("reads the offset from the middle of the round trip", () => {
    // Sent at 1000 by this clock, back at 1100; the app said 5050.
    expect(clockSample(1_000, 1_100, 5_050)).toEqual({ offsetMs: 4_000, rttMs: 100 });
  });

  it("believes the quickest recent trip, since its middle is the surest", () => {
    let samples = addClockSample([], clockSample(0, 400, 1_400)); // slow: says 1200
    samples = addClockSample(samples, clockSample(1_000, 1_020, 2_010)); // quick: says 1000
    samples = addClockSample(samples, clockSample(2_000, 2_300, 3_450)); // slow: says 1300
    expect(clockOffset(samples)).toBe(1_000);
  });

  it("has nothing to say before the first trip", () => {
    expect(clockOffset([])).toBeNull();
  });

  it("keeps only the recent trips, so a drifting clock is followed", () => {
    let samples = addClockSample([], clockSample(0, 2, 1_001));
    for (let i = 1; i <= CLOCK_SAMPLES; i++) samples = addClockSample(samples, clockSample(i * 1_000, i * 1_000 + 50, i * 1_000 + 25 + 900));
    expect(samples).toHaveLength(CLOCK_SAMPLES);
    expect(clockOffset(samples)).toBe(900);
  });
});

describe("parseScreenAnswer", () => {
  it("reads the relay's answer, with or without a frame", () => {
    expect(parseScreenAnswer({ now: 5, at: null, frame: null })).toEqual({ now: 5, at: null, frame: null });
    const frame: ScreenFrame = { decks: null, song: null };
    expect(parseScreenAnswer({ now: 5, at: 4, frame })).toEqual({ now: 5, at: 4, frame });
  });

  it("is null for anything else, such as a sign-in page read as JSON", () => {
    expect(parseScreenAnswer(null)).toBeNull();
    expect(parseScreenAnswer({ error: "Bad song" })).toBeNull();
  });
});
