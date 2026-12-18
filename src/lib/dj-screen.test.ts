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
  approach,
  beatFlash,
  deckFor,
  deckGain,
  faderLeads,
  HANDOVER_FULL,
  HANDOVER_GONE,
  mixDecks,
  mixPresence,
  clockOffset,
  clockSample,
  deckLevel,
  levelFromDb,
  lyricView,
  parseScreenAnswer,
  parseScreenFrame,
  parseScreenSettings,
  phraseBegins,
  NO_SURGES,
  SECTION_SURGE,
  surgeAt,
  type Surges,
  SOUND_DELAY_MAX_MS,
  SOUND_DELAY_MIN_MS,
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
  loudnessDb: -9,
  playing: true,
  segment: null,
  segmentBar: null,
  upcomingSegment: null,
  ...overrides,
});

const frame = (
  decks: ScreenDeck[],
  onAir: number | null,
  extra: Partial<ScreenFrame> = {},
  crossfader: number | null = null,
): ScreenFrame => ({
  decks: { onAir, mixing: decks.filter((d) => d.playing).length > 1, crossfader, decks },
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

  it("reads a frame from a bridge that sends no crossfader as not knowing it", () => {
    const old = { decks: { onAir: 1, mixing: false, decks: [deck({})] }, song: null };
    expect(parseScreenFrame(old)?.decks?.crossfader).toBeNull();
    expect(parseScreenFrame({ ...old, decks: { ...old.decks, crossfader: 1.5 } })).toBeNull();
  });

  it("reads a deck from a bridge that sends no loudness or part's bar as not knowing them", () => {
    const older: Partial<ScreenDeck> = deck({});
    delete older.loudnessDb;
    delete older.segmentBar;
    const read = parseScreenFrame({ decks: { onAir: 1, mixing: false, decks: [older] }, song: null });
    expect(read?.decks?.decks[0].loudnessDb).toBeNull();
    expect(read?.decks?.decks[0].segmentBar).toBeNull();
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

  it("stops calling a song coming in once the mix has handed over to it", () => {
    // Past halfway deck 2 is on air, and deck 1 - still playing - is the song going out.
    const going = deck({ timeS: 220 });
    const coming = deck({ deck: 2, title: "Waterloo", timeS: 12 });
    expect(songComingIn(frame([going, coming], 1))?.title).toBe("Waterloo");
    expect(songComingIn(frame([going, coming], 2))).toBeNull();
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

  it("looks back for a room that hears the song late, across the bar line", () => {
    // Two beats a second: a quarter of a second before beat 0.25 of bar 10 is beat 3.75 of bar 9.
    const back = runOn(deck({ timeS: 30, barPhase: 0.25, bpm: 120 }), -250);
    expect(back.timeS).toBeCloseTo(29.75);
    expect(back.barPhase).toBeCloseTo(3.75);
    expect(back.bar).toBe(9);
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
      decks: { onAir: over.deck ?? 1, mixing: false, crossfader: null, decks: [deck(over)] },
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

  it("surges at the top of an eight-bar phrase, counted from where the part began", () => {
    // As measured: a part beginning on bar 22 has its phrases on 30 and 38, not 24 and 32.
    expect(phraseBegins(29, 30, 22)).toBe(true);
    expect(phraseBegins(37, 38, 22)).toBe(true);
    expect(phraseBegins(23, 24, 22)).toBe(false);
    expect(phraseBegins(30, 30, 22)).toBe(false);
    expect(phraseBegins(30, 31, 22)).toBe(false);
    // The part's own first bar is its own surge, not a phrase's.
    expect(phraseBegins(21, 22, 22)).toBe(false);
    // A jump back to a cue point is not the music arriving somewhere.
    expect(phraseBegins(46, 30, 22)).toBe(false);
    expect(phraseBegins(null, 30, 22)).toBe(false);
    // With no part named there is nothing to count from.
    expect(phraseBegins(15, 16, null)).toBe(false);
  });

  it("reads a deck's level from its averaged loudness, or its meter from an older bridge", () => {
    expect(deckLevel(deck({ loudnessDb: -20, meterDb: -4 }))).toBeCloseTo(0.5);
    expect(deckLevel(deck({ loudnessDb: null, meterDb: -4 }))).toBe(1);
    expect(deckLevel(deck({ loudnessDb: null, meterDb: null }))).toBe(0);
  });
});

describe("the surges", () => {
  type Now = { deck?: number | null; bar: number | null; sectionBar: number | null; level?: number };
  /** Runs frames through `surgeAt` from the start, and the surge each one gave. */
  const run = (frames: Now[], from: Surges = NO_SURGES) => {
    let state = from;
    return frames.map((f) => {
      const out = surgeAt(state, { deck: f.deck === undefined ? 2 : f.deck, level: f.level ?? 0.8, ...f });
      state = out.state;
      return out.kick;
    });
  };

  it("leaps at each phrase counted from where the part began, and not before a part is known", () => {
    const kicks = run([
      { bar: 13, sectionBar: null },
      { bar: 14, sectionBar: null },
      { bar: 22, sectionBar: 22 },
      { bar: 29, sectionBar: 22 },
      { bar: 30, sectionBar: 22 },
      { bar: 31, sectionBar: 22 },
    ]);
    expect(kicks[1]).toBe(0);
    // Unknown to known, as the bridge learns it on the part's downbeat: the part's own leap.
    expect(kicks[2]).toBe(SECTION_SURGE);
    expect(kicks[3]).toBe(0);
    expect(kicks[4]).toBeCloseTo(0.85);
    expect(kicks[5]).toBe(0);
  });

  it("does not leap on the first frame it sees, whatever it is in the middle of", () => {
    expect(run([{ bar: 30, sectionBar: 30 }, { bar: 30, sectionBar: 30 }])).toEqual([0, 0]);
  });

  it("holds a new part for its downbeat when the room hears the song later than the frame arrives", () => {
    // The frame naming bar 30's part arrives while bar 29 is still being drawn.
    const kicks = run([
      { bar: 29, sectionBar: 22 },
      { bar: 29, sectionBar: 30 },
      { bar: 29, sectionBar: 30 },
      { bar: 30, sectionBar: 30 },
      { bar: 30, sectionBar: 30 },
    ]);
    expect(kicks).toEqual([0, 0, 0, SECTION_SURGE, 0]);
  });

  it("gives a downbeat one leap when the phrase is drawn before the frame naming the part arrives", () => {
    const kicks = run([
      { bar: 29, sectionBar: 22 },
      { bar: 30, sectionBar: 22 },
      { bar: 30, sectionBar: 30 },
      { bar: 31, sectionBar: 30 },
    ]);
    expect(kicks[1]).toBeGreaterThan(0);
    expect(kicks.slice(2)).toEqual([0, 0]);
  });

  it("does not leap at a handover or for a quiet phrase", () => {
    // The next song is on the other deck: its part is not a new part of this song.
    expect(run([{ bar: 37, sectionBar: 30 }, { deck: 1, bar: 0, sectionBar: 0 }, { deck: 1, bar: 1, sectionBar: 0 }])).toEqual([0, 0, 0]);
    expect(run([{ bar: 37, sectionBar: 30, level: 0.1 }, { bar: 38, sectionBar: 30, level: 0.1 }])).toEqual([0, 0]);
    // Nothing playing.
    expect(run([{ deck: null, bar: null, sectionBar: null }, { deck: null, bar: null, sectionBar: null }])).toEqual([0, 0]);
  });
});

describe("the planner's settings for the screen", () => {
  it("reads the sound delay and the beat test, and defaults what is missing or out of range", () => {
    expect(parseScreenSettings({ delayMs: 120, beatTest: true, backdrop: "auto" })).toEqual({ delayMs: 120, beatTest: true });
    expect(parseScreenSettings({ delayMs: -300 })).toEqual({ delayMs: -300, beatTest: false });
    expect(parseScreenSettings({ delayMs: SOUND_DELAY_MAX_MS + 1, beatTest: "yes" })).toEqual({ delayMs: 0, beatTest: false });
    expect(parseScreenSettings({ delayMs: SOUND_DELAY_MIN_MS - 1 }).delayMs).toBe(0);
    expect(parseScreenSettings({ delayMs: 12.5 }).delayMs).toBe(0);
    expect(parseScreenSettings(null)).toEqual({ delayMs: 0, beatTest: false });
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

describe("the handover", () => {
  it("tells the deck going out from the one coming in by where each is in its song", () => {
    const out = deck({ deck: 2, timeS: 215, durationS: 230 });
    const into = deck({ deck: 1, title: "Waterloo", timeS: 10, durationS: 170 });
    expect(mixDecks(frame([into, out], 2))).toEqual({ out, into });
    // With no lengths, the deck further in is the one going out.
    const a = deck({ durationS: null, timeS: 4 });
    const b = deck({ deck: 2, durationS: null, timeS: 180 });
    expect(mixDecks(frame([a, b], 1))?.out.deck).toBe(2);
    expect(mixDecks(frame([deck({}), deck({ deck: 2, playing: false })], 1))).toBeNull();
  });

  it("keeps the words on the deck that holds the song being drawn", () => {
    const out = deck({ timeS: 220 });
    const into = deck({ deck: 2, title: "Waterloo", artist: "ABBA", durationS: 170, timeS: 12 });
    const f = frame([out, into], 2);
    const dancingQueen = { title: "Dancing Queen", artist: "ABBA", album: null, durationS: 230 };
    expect(deckFor(f, dancingQueen)?.deck).toBe(1);
    expect(deckFor(f, { title: "Waterloo", artist: "ABBA", album: null, durationS: 170 })?.deck).toBe(2);
    expect(deckFor(f, { title: "Kōwhai", artist: null, album: null, durationS: null })?.deck).toBe(2);
    expect(deckFor(f, null)?.deck).toBe(2);
  });

  it("follows the crossfader only when a mix began with it at an end", () => {
    expect(faderLeads(0)).toBe(true);
    expect(faderLeads(0.97)).toBe(true);
    expect(faderLeads(0.5)).toBe(false);
    expect(faderLeads(null)).toBe(false);
  });

  it("is fully up near either end, gone around halfway, and the same both ways", () => {
    expect(mixPresence(0)).toBe(1);
    expect(mixPresence(1)).toBe(1);
    expect(mixPresence(0.5 - HANDOVER_FULL)).toBe(1);
    expect(mixPresence(0.5)).toBe(0);
    expect(mixPresence(0.5 + HANDOVER_GONE / 2)).toBe(0);
    expect(mixPresence(0.46)).toBeCloseTo(mixPresence(0.54), 10);
    // Falling steadily as the crossfader nears halfway from deck 1.
    const fall = [0.9, 0.6, 0.3, 0.1].map((f) => mixPresence(0.5 - (HANDOVER_GONE + (HANDOVER_FULL - HANDOVER_GONE) * f)));
    expect(fall).toEqual([...fall].sort((x, y) => y - x));
    expect(new Set(fall).size).toBe(4);
  });

  it("keeps both decks loud through halfway, so the pulse never drops at the handover", () => {
    expect(deckGain(1, 0)).toBe(1);
    expect(deckGain(2, 0)).toBe(0);
    expect(deckGain(1, 0.5)).toBe(1);
    expect(deckGain(2, 0.5)).toBe(1);
    expect(deckGain(1, 0.75)).toBeCloseTo(0.5);
    expect(deckGain(2, 1)).toBe(1);
    expect(deckGain(3, 0.2)).toBe(1);
  });

  it("approaches a target at the same pace whatever the frame rate", () => {
    const sixty = Array.from({ length: 6 }).reduce<number>((v) => approach(v, 1, 1000 / 60, 100), 0);
    const thirty = Array.from({ length: 3 }).reduce<number>((v) => approach(v, 1, 1000 / 30, 100), 0);
    expect(sixty).toBeCloseTo(thirty, 10);
    expect(approach(0, 1, 100, 100)).toBeCloseTo(1 - Math.exp(-1));
    expect(approach(0.4, 1, 0, 100)).toBe(0.4);
    expect(approach(0.4, 1, 16, 0)).toBe(1);
  });
});
