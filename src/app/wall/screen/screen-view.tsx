"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { MirrorBall } from "@/app/(public)/_dance-floor/mirror-ball";
import { Duogram } from "@/components/duogram";
import { RESTING_DRIVE, type MusicDrive } from "@/components/react-bits/music-drive";
import {
  autoPool,
  backdropFor,
  backdropOf,
  isLeftOut,
  parseAutoExcluded,
  parseBackdropChoice,
  roomLook,
  type AutoExclusion,
  type BackdropChoice,
  type LookRef,
} from "@/lib/dj-backdrops";
import {
  addClockSample,
  approach,
  beatFlash,
  beatPulse,
  clockOffset,
  clockSample,
  deckFor,
  deckGain,
  deckLevel,
  easeInto,
  easingAt,
  faderLeads,
  lyricView,
  mixPresence,
  onAirDeck,
  parseScreenAnswer,
  parseScreenSettings,
  isNewDeploy,
  phraseBegins,
  NO_EASING,
  runOn,
  samePlay,
  screenSongKey,
  songComingIn,
  songOnAir,
  songsWaiting,
  type ClockSample,
  type Easing,
  type LyricView,
  type ScreenAnswer,
  type ScreenFrame,
  type ScreenSong,
} from "@/lib/dj-screen";
import { RELAY_STALE_MS } from "@/lib/dj-screen-relay";
import {
  asHeard,
  easeEnergy,
  dropHold,
  energyOnSection,
  followSection,
  parseSection,
  sectionBeat,
  sectionEnergy,
  type SectionReading,
  type SectionState,
} from "@/lib/dj-sections";
import type { LyricLine, Lyrics } from "@/lib/lyrics";
import { songAsShown } from "@/lib/profanity";
import { describeSong } from "@/lib/songs";
import type { ScreenLyricsResponse } from "./lyrics/route";
import { useIdle } from "../use-idle";
import { Backdrop, type Album } from "./backdrop";
/**
 * How often to read the app's clock, once it has been read a few times
 * quickly. The clock is all this asks for: frames arrive on their own,
 * pushed down `/wall/screen/decks/live` - though the answer carries the
 * newest frame too, which keeps the words going if the stream cannot get
 * through.
 */
const CLOCK_MS = 2000;
/**
 * The same while the beat test is on: the couple are moving the sound
 * delay in the planner and watching this screen for the change, and two
 * seconds between a nudge and its effect is too long to tune by.
 */
const CLOCK_TUNING_MS = 500;
const CLOCK_QUICK_MS = 250;
const CLOCK_QUICK_TIMES = 8;
/** An answer this slow is abandoned for the next question. */
const CLOCK_TIMEOUT_MS = 4000;
/** No answer from the app for this long and it is taken to be out of reach. */
const UNREACHABLE_MS = 5000;
/** A stream the browser has given up on (a 502 while the app restarts) is opened again after this. */
const REOPEN_MS = 2000;
/** A lookup that failed (the catalogue was down) is tried again after this. */
const RETRY_MS = 20_000;
/** How often to ask for the wall's photographs, as often as the wall itself does. */
const ALBUM_MS = 20_000;
const IDLE_MS = 2500;

/*
 * The handover between songs (see `mixPresence` in dj-screen.ts). The
 * song on screen has a presence, 0 to 1, that is its opacity and sets its
 * scale; it follows the crossfader through a mix, and fades out by the
 * clock before the next song when nothing better says how to.
 */
/**
 * How quickly the presence follows the crossfader, and fades a new song
 * in: the time to close all but 1/e of the gap. Smooths the bridge's four
 * readings a second into one fade.
 */
const FOLLOW_TAU_MS = 200;
/** The same for a song fading out because the next is waiting for it to go: gone in under half a second. */
const LEAVE_TAU_MS = 110;
/** A presence this low is gone, and the next song takes its place. */
const SWAP_AT = 0.02;
/**
 * The scale the song going out drifts up to as it fades, and the one the
 * song coming in grows from: the room moving forward through one into
 * the next, never one shrinking into the other.
 */
const LEAVE_SCALE = 1.06;
const ARRIVE_SCALE = 0.94;
/**
 * How long a song that has just arrived rests on its album, fully up,
 * before its words take over - even when they are already being sung.
 * The handover is the one moment the room looks up to see what is on,
 * and the album answers that; then the album flies to the corner as the
 * words come in.
 */
const ALBUM_REST_MS = 1500;
/** A presence this high counts as fully up, for the rest. */
const RESTING_AT = 0.9;

/*
 * The music's level, as the backdrop hears it. The bridge sends a
 * loudness already averaged over a second or so, four times a second;
 * these blend one reading into the next, quicker going up than down, and
 * by the clock rather than per frame, so a projector at 120Hz moves the
 * same as one at 60.
 */
const LEVEL_RISE_TAU_MS = 150;
const LEVEL_FALL_TAU_MS = 450;

/** A finished lookup. One still out is in `inFlight`, not here. */
type Entry =
  | { status: "ready"; lyrics: Lyrics; cover: string | null }
  | { status: "failed"; at: number };

/** What changes the picture, as against what only moves it: compared before every render. */
type Scene = {
  /** Frames arriving from the bridge. */
  bridge: boolean;
  /** djay's OSC among them, so positions are known. */
  djay: boolean;
  song: ScreenSong | null;
  /**
   * The song's tempo as it went on air, for Auto's choice of backdrop.
   * Not compared: a tempo nudged mid-song is not a new picture, so the
   * scene keeps the reading it had when the song arrived.
   */
  bpm: number | null;
  comingIn: ScreenSong | null;
  waiting: ScreenSong[];
};

const NO_SCENE: Scene = { bridge: false, djay: false, song: null, bpm: null, comingIn: null, waiting: [] };

function sameScene(a: Scene, b: Scene): boolean {
  const key = (s: ScreenSong | null) => (s ? screenSongKey(s) : "");
  return (
    a.bridge === b.bridge &&
    a.djay === b.djay &&
    key(a.song) === key(b.song) &&
    key(a.comingIn) === key(b.comingIn) &&
    a.waiting.map(key).join("\n") === b.waiting.map(key).join("\n")
  );
}

const NO_VIEW: LyricView = { index: -1, current: false, upcoming: false };

/** The newest frame, as the screen keeps time from it. */
type Held = {
  frame: ScreenFrame;
  /**
   * When the room hears what the frame says, by this device's clock
   * (`Date.now()`): when it was true, plus the sound delay set in the
   * planner. Everything timed by the song runs on from here.
   */
  at: number;
  /** The same, in the app's clock as stamped: to tell a newer frame from an older one. */
  appAt: number;
  /** A re-sync's wobble, easing out. */
  easing: Easing;
  /**
   * Whether the mix under way, if one is, is the crossfader's: it was at
   * an end when the mix began (`faderLeads`). Then the screen hands over
   * as the crossfader moves; otherwise it fades by the clock.
   */
  faderLed: boolean;
};

/**
 * Where `song` is at `nowMs`, as the screen shows it - or the song on air,
 * with none given. The re-sync's easing belongs to the deck on air only.
 */
function shownAt(
  held: Held,
  nowMs: number,
  song: ScreenSong | null = null,
): { timeS: number | null; barPhase: number | null; bar: number | null } {
  const deck = deckFor(held.frame, song);
  if (!deck) return { timeS: null, barPhase: null, bar: null };
  const at = runOn(deck, nowMs - held.at);
  const eased = deck === onAirDeck(held.frame) ? easingAt(held.easing, nowMs) : 0;
  return { ...at, timeS: at.timeS === null ? null : at.timeS + eased };
}

const keyOf = (song: ScreenSong | null) => (song ? screenSongKey(song) : null);

export function ScreenView({
  couple,
  danceQr,
  backdrop: initialChoice,
  autoExcluded: initialExcluded,
  album: initialAlbum,
}: {
  couple: { a: string; b: string };
  /** The dance floor's venue QR code as SVG markup, when it is open. */
  danceQr: string | null;
  /** The backdrop the couple chose in the planner when the page loaded; kept current by the clock's answers. */
  backdrop: BackdropChoice;
  /** The backdrops and looks left out of Auto when the page loaded; kept current the same way. */
  autoExcluded: AutoExclusion[];
  /** The wall's photographs by id, newest first, for the photo wall; kept current by asking again. */
  album: Album;
}) {
  const idle = useIdle(IDLE_MS);
  const frameRef = useRef<Held | null>(null);
  const [scene, setScene] = useState<Scene>(NO_SCENE);
  // The song on air, as the frame loop reads it, and the song the screen
  // is drawing - which stays on the last one until it has faded out.
  const onAirRef = useRef<ScreenSong | null>(null);
  const [drawn, setDrawn] = useState<ScreenSong | null>(null);
  const drawnRef = useRef<ScreenSong | null>(null);
  // The song that has rested on its album long enough for its words.
  const [rested, setRested] = useState<string | null>(null);
  const [reachable, setReachable] = useState(true);
  // Whether the first question to the app has been answered (or given
  // up on). The backdrop waits for it: the answer says what is on air, and
  // drawing the room's starfield for that moment would only compile one
  // shader to cross out of the next.
  const [settled, setSettled] = useState(false);
  const [entries, setEntries] = useState<Record<string, Entry>>({});
  // Kept with the lines it was worked out for, so a new song's first
  // render never shows the last song's line number against its words.
  const [seen, setSeen] = useState<{ lines: LyricLine[] | null; view: LyricView }>({ lines: null, view: NO_VIEW });
  const drive = useRef<MusicDrive>({ ...RESTING_DRIVE });
  const [choice, setChoice] = useState<BackdropChoice>(initialChoice);
  const [excluded, setExcluded] = useState<AutoExclusion[]>(initialExcluded);
  // Whether the app has been deployed again since this page loaded.
  const [newDeploy, setNewDeploy] = useState(false);
  // The planner's sound delay, read as each frame arrives, and whether the
  // beat test is up. Both kept current by the clock's answers.
  const delayRef = useRef(0);
  const [beatTest, setBeatTest] = useState<{ on: boolean; delayMs: number }>({ on: false, delayMs: 0 });
  const beatTestOn = useRef(false);
  // The planner's dials for how the backdrop moves, as fractions of as
  // built: the push on each beat, and a drop's hold and surge.
  const movement = useRef({ beat: 1, drop: 1 });
  const beatRef = useRef<HTMLDivElement>(null);
  const coverRef = useRef<HTMLDivElement>(null);
  const handoverRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const nowRef = useRef<HTMLDivElement>(null);

  // The feed. The bridge sends djay's decks to the app the moment
  // anything changes and a few times a second besides, and the app pushes
  // each frame straight on down an event stream (`dj-screen-relay.ts`).
  // Each frame says when it was true in the app's clock, and the screen
  // reads that clock every couple of seconds off the quickest recent round
  // trip - so a frame slowed by the marquee's wifi is run on from when it
  // was true, not from when it arrived, and between changes a frame is
  // only a re-sync: the page keeps time on its own.
  useEffect(() => {
    let stopped = false;
    let clockTimer: ReturnType<typeof setTimeout> | undefined;
    let reopenTimer: ReturnType<typeof setTimeout> | undefined;
    let samples: ClockSample[] = [];
    let asked = 0;
    let lastAnswer = performance.now();
    let lastFrame = performance.now();
    let inFlight: AbortController | null = null;
    let source: EventSource | null = null;

    const lost = () => {
      frameRef.current = null;
      onAirRef.current = null;
      setScene((previous) => (previous.bridge ? NO_SCENE : previous));
    };

    const take = (answer: ScreenAnswer) => {
      if (answer.frame === null || answer.at === null) return;
      lastFrame = performance.now();
      const previous = frameRef.current;
      // The stream and the clock's answer can both carry the same frame.
      if (previous && answer.at <= previous.appAt) return;
      const frame = answer.frame;
      const nowMs = Date.now();
      const at = answer.at - (clockOffset(samples) ?? 0) + delayRef.current;
      const deck = onAirDeck(frame);
      // The same song playing on: ease out the difference rather than
      // jumping, so a frame a few hundredths behind the last never takes
      // a line back down.
      const easing =
        previous && deck && samePlay(previous.frame, frame)
          ? easeInto(shownAt(previous, nowMs).timeS, runOn(deck, nowMs - at).timeS, nowMs, true)
          : NO_EASING;
      // Whether the crossfader leads is settled as the mix begins, from
      // where it sat then, and holds for the rest of the mix.
      const mixing = frame.decks?.mixing ?? false;
      const faderLed = mixing
        ? previous?.frame.decks?.mixing
          ? previous.faderLed
          : faderLeads(frame.decks?.crossfader ?? null)
        : false;
      frameRef.current = { frame, at, appAt: answer.at, easing, faderLed };
      onAirRef.current = songOnAir(frame);
      const next: Scene = {
        bridge: true,
        djay: frame.decks !== null,
        song: songOnAir(frame),
        bpm: deck?.bpm ?? null,
        comingIn: songComingIn(frame),
        waiting: songsWaiting(frame),
      };
      setScene((current) => (sameScene(current, next) ? current : next));
    };

    const askClock = async () => {
      const controller = new AbortController();
      inFlight = controller;
      const giveUp = setTimeout(() => controller.abort(), CLOCK_TIMEOUT_MS);
      const sentAt = Date.now();
      try {
        const response = await fetch("/wall/screen/decks", { cache: "no-store", signal: controller.signal });
        // A session that has ended answers with the sign-in page.
        const json: unknown = response.ok && !response.redirected ? await response.json() : null;
        const answer = parseScreenAnswer(json);
        if (!answer) throw new Error("not an answer");
        // The answer is an object once it parses; the couple's choices ride beside the frame.
        setChoice(parseBackdropChoice((json as { backdrop?: unknown }).backdrop));
        const nextExcluded = parseAutoExcluded((json as { autoExcluded?: unknown }).autoExcluded);
        // A new array every answer; kept as the old one while it says the same, or the screen would re-render every two seconds.
        setExcluded((current) => (current.join() === nextExcluded.join() ? current : nextExcluded));
        if (isNewDeploy(process.env.NEXT_DEPLOYMENT_ID, (json as { build?: unknown }).build)) setNewDeploy(true);
        const settings = parseScreenSettings(json);
        delayRef.current = settings.delayMs;
        beatTestOn.current = settings.beatTest;
        movement.current = { beat: settings.beatPercent / 100, drop: settings.dropPercent / 100 };
        setBeatTest((current) =>
          current.on === settings.beatTest && current.delayMs === settings.delayMs
            ? current
            : { on: settings.beatTest, delayMs: settings.delayMs },
        );
        samples = addClockSample(samples, clockSample(sentAt, Date.now(), answer.now));
        lastAnswer = performance.now();
        setReachable(true);
        take(answer);
      } catch {
        if (stopped) return;
        // One slow answer is the wifi; a run of them is the app gone.
        if (performance.now() - lastAnswer > UNREACHABLE_MS) {
          setReachable(false);
          lost();
        }
      } finally {
        clearTimeout(giveUp);
      }
      asked += 1;
      if (!stopped) setSettled(true);
      if (!stopped) {
        const wait = asked < CLOCK_QUICK_TIMES ? CLOCK_QUICK_MS : beatTestOn.current ? CLOCK_TUNING_MS : CLOCK_MS;
        clockTimer = setTimeout(askClock, wait);
      }
    };

    const open = () => {
      source = new EventSource("/wall/screen/decks/live");
      source.onmessage = (event: MessageEvent<string>) => {
        try {
          const answer = parseScreenAnswer(JSON.parse(event.data));
          if (answer) take(answer);
        } catch {
          // Not a frame; the next one will be.
        }
      };
      // A dropped connection is retried by the browser itself; one it
      // gave up on (an error status, the sign-in page) is closed, and is
      // opened again here.
      source.onerror = () => {
        if (stopped || source?.readyState !== EventSource.CLOSED) return;
        clearTimeout(reopenTimer);
        reopenTimer = setTimeout(open, REOPEN_MS);
      };
    };

    // The bridge sends several times a second while a screen is watching;
    // nothing for a few seconds means it has stopped.
    const staleness = setInterval(() => {
      if (frameRef.current && performance.now() - lastFrame > RELAY_STALE_MS) lost();
    }, 500);

    void askClock();
    open();
    return () => {
      stopped = true;
      clearTimeout(clockTimer);
      clearTimeout(reopenTimer);
      clearInterval(staleness);
      inFlight?.abort();
      source?.close();
    };
  }, []);

  // The words, asked for as soon as a deck holds the song - on air or
  // waiting - so they are there when it starts.
  const wanted = [scene.song, scene.comingIn, ...scene.waiting].filter((s): s is ScreenSong => s !== null);
  const wantedKeys = wanted.map(screenSongKey).join("\n");
  // One controller for the page's life, not per run: a run that starts
  // while a lookup is out must not cancel it and leave it loading forever.
  const lookups = useRef<AbortController | null>(null);
  const inFlight = useRef(new Set<string>());
  useEffect(() => {
    lookups.current = new AbortController();
    return () => lookups.current?.abort();
  }, []);
  // A failed lookup comes round again on a timer rather than waiting for
  // the song to change.
  const anyFailed = Object.values(entries).some((entry) => entry.status === "failed");
  const [retryTick, setRetryTick] = useState(0);
  useEffect(() => {
    if (!anyFailed) return;
    const timer = setInterval(() => setRetryTick((n) => n + 1), RETRY_MS);
    return () => clearInterval(timer);
  }, [anyFailed]);
  useEffect(() => {
    const controller = lookups.current;
    if (!controller) return;
    const now = Date.now();
    for (const song of wanted) {
      const key = screenSongKey(song);
      const entry = entries[key];
      if (inFlight.current.has(key) || (entry && (entry.status !== "failed" || now - entry.at < RETRY_MS))) continue;
      inFlight.current.add(key);
      const params = new URLSearchParams({ title: song.title });
      if (song.artist) params.set("artist", song.artist);
      if (song.durationS !== null) params.set("duration", String(Math.round(song.durationS)));
      fetch(`/wall/screen/lyrics?${params}`, { signal: controller.signal })
        .then((response) => (response.ok ? (response.json() as Promise<ScreenLyricsResponse>) : Promise.reject()))
        .then((body) => setEntries((all) => ({ ...all, [key]: { status: "ready", ...body } })))
        .catch(() => {
          if (!controller.signal.aborted) setEntries((all) => ({ ...all, [key]: { status: "failed", at: Date.now() } }));
        })
        .finally(() => inFlight.current.delete(key));
    }
    // `wanted` is rebuilt every render; its keys are what it means, and
    // `entries` is read only to skip what is already asked for.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wantedKeys, retryTick]);

  // The wall's photographs, asked for again as often as the wall asks.
  // Kept as the same array while nothing has changed, so the photo wall
  // does not cross into a copy of itself.
  const [album, setAlbum] = useState<Album>(initialAlbum);
  useEffect(() => {
    const controller = new AbortController();
    const timer = setInterval(async () => {
      try {
        const response = await fetch("/wall/screen/photos", { cache: "no-store", signal: controller.signal });
        const json: unknown = response.ok && !response.redirected ? await response.json() : null;
        const ids = (json as { photos?: unknown } | null)?.photos;
        if (!Array.isArray(ids) || !ids.every((id) => Number.isInteger(id))) return;
        setAlbum((current) => (current.join(",") === ids.join(",") ? current : (ids as number[])));
      } catch {
        // Out of reach: the photo wall keeps what it has, and the next question may get through.
      }
    }, ALBUM_MS);
    return () => {
      clearInterval(timer);
      controller.abort();
    };
  }, []);

  const songKey = keyOf(drawn);
  const entry = songKey ? entries[songKey] : undefined;

  // A new deploy is picked up by reloading, at the first quiet moment:
  // at once with nothing on air, otherwise as the song drawn changes,
  // when the last one has faded and the screen is at its emptiest. Left
  // running, the old code would go on reading the new server's answers
  // by the old rules - a backdrop it has never heard of as Auto, say.
  const songAtDeploy = useRef<string | null | undefined>(undefined);
  useEffect(() => {
    if (!newDeploy) return;
    if (songAtDeploy.current === undefined) songAtDeploy.current = songKey;
    if (songKey === null || songKey !== songAtDeploy.current) window.location.reload();
  }, [newDeploy, songKey]);
  const lines: LyricLine[] | null =
    scene.djay && entry?.status === "ready" && entry.lyrics.kind === "synced" ? entry.lyrics.lines : null;
  const linesRef = useRef(lines);
  useEffect(() => {
    linesRef.current = lines;
  }, [lines]);

  // The frame loop: where the song is, which line that makes, the music
  // into the backdrop, and the handover from one song to the next. React
  // hears only when the line or the song drawn changes.
  useEffect(() => {
    let raf = 0;
    let level = 0;
    let lastBar: number | null = null;
    let heard: SectionReading | null = null;
    let section: SectionState | null = null;
    let lastView = NO_VIEW;
    let lastLines: LyricLine[] | null = null;
    let lastT: number | null = null;
    let presence = 1;
    let phase: "steady" | "leaving" | "arriving" = "steady";
    // Which song's rest is being counted, from when it was first fully
    // up; and the song whose rest is over, as told to React.
    let restKey: string | null = null;
    let restFrom: number | null = null;
    let restedKey: string | null = null;
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)");
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      const dt = lastT === null ? 0 : t - lastT;
      lastT = t;
      const nowMs = Date.now();
      const latest = frameRef.current;
      const decks = latest?.frame.decks ?? null;
      const deck = latest ? onAirDeck(latest.frame) : null;
      const moving = deck !== null && deck.playing;
      // The crossfader, while a mix it leads is under way.
      const fader = latest?.faderLed && decks?.mixing ? decks.crossfader : null;

      // The handover. A new song waits for the one on screen to go: in a
      // mix the crossfader has usually faded it already, and otherwise it
      // fades out quickly now. Into or out of nothing is the scenes'
      // own cross-fade, and needs no waiting.
      const want = onAirRef.current;
      let waiting = keyOf(want) !== keyOf(drawnRef.current);
      if (waiting && (want === null || drawnRef.current === null || presence < SWAP_AT)) {
        drawnRef.current = want;
        setDrawn(want);
        waiting = false;
        if (want !== null && presence < SWAP_AT) phase = "arriving";
      }
      const target = waiting ? 0 : fader !== null ? mixPresence(fader) : 1;
      presence = approach(presence, target, dt, waiting ? LEAVE_TAU_MS : FOLLOW_TAU_MS);
      if (phase !== "arriving" && target < presence - 0.001) phase = "leaving";
      if (presence > 0.995) phase = "steady";
      const scale =
        reduced?.matches || phase === "steady"
          ? 1
          : phase === "arriving"
            ? ARRIVE_SCALE + (1 - ARRIVE_SCALE) * presence
            : 1 + (LEAVE_SCALE - 1) * (1 - presence);
      // The rest on the album, counted from when the song is fully up.
      const drawnKey = keyOf(drawnRef.current);
      if (drawnKey !== null && drawnKey !== restedKey) {
        if (restKey !== drawnKey) {
          restKey = drawnKey;
          restFrom = null;
        }
        if (restFrom === null && presence >= RESTING_AT) restFrom = t;
        if (restFrom !== null && t - restFrom >= ALBUM_REST_MS) {
          restedKey = drawnKey;
          setRested(drawnKey);
        }
      }
      const handover = handoverRef.current;
      if (handover) {
        handover.style.opacity = String(presence);
        handover.style.transform = scale === 1 ? "" : `scale(${scale})`;
      }

      // The words keep the time of the song drawn, which for a moment
      // after a handover is not the song on air.
      const at = latest ? shownAt(latest, nowMs, drawnRef.current) : { timeS: null, barPhase: null, bar: null };
      const current = linesRef.current;
      const nextView = current && at.timeS !== null ? lyricView(current, at.timeS) : NO_VIEW;
      if (
        current !== lastLines ||
        nextView.index !== lastView.index ||
        nextView.current !== lastView.current ||
        nextView.upcoming !== lastView.upcoming
      ) {
        lastView = nextView;
        lastLines = current;
        setSeen({ lines: current, view: nextView });
      }

      // The music: the deck on air, or in a crossfader mix both decks as
      // loud as the crossfader lets each be, so the pulse passes from one
      // song to the other across the mix instead of switching at halfway.
      let loudness = 0;
      let flash = 0;
      let push = 0;
      if (fader !== null && latest && decks) {
        for (const d of decks.decks) {
          if (!d.playing) continue;
          const gain = deckGain(d.deck, fader);
          const deckPhase = runOn(d, nowMs - latest.at).barPhase;
          loudness = Math.max(loudness, gain * deckLevel(d));
          flash = Math.max(flash, gain * beatFlash(deckPhase));
          push = Math.max(push, gain * beatPulse(deckPhase));
        }
      } else if (moving && latest) {
        const deckPhase = shownAt(latest, nowMs).barPhase;
        loudness = deckLevel(deck);
        flash = beatFlash(deckPhase);
        push = beatPulse(deckPhase);
      }
      // How hard the music is going, not where the beat is: that is the
      // flash's, from djay's grid. A single meter reading is no guide to
      // the beat (it swings inside every one, at no steady point), so the
      // level is an average, eased from one reading to the next.
      level = approach(level, loudness, dt, loudness > level ? LEVEL_RISE_TAU_MS : LEVEL_FALL_TAU_MS);
      drive.current.level = level;
      drive.current.beat = flash;
      const place = moving && latest ? shownAt(latest, nowMs) : null;
      const bar = place?.bar ?? null;
      // The song's shape, from djay's sections (`dj-sections.ts`): how
      // fast the backdrop moves, eased, and how hard a new section lands.
      // While djay names sections they are the kicks, and the eight-bar
      // phrase is only for a song it has not analysed: the two would
      // burst on the same bar line, the phrase a frame ahead. A new
      // section waits for its downbeat to come round on screen
      // (`asHeard`), so a sound delay moves it with the beat.
      heard = asHeard(
        heard,
        moving ? { deck: deck.deck, segment: deck.segment, upcoming: deck.upcomingSegment, bar } : null,
        moving ? deck.segmentBar : null,
      );
      const followed = followSection(section, heard);
      section = followed.state;
      drive.current.energy = energyOnSection(
        easeEnergy(drive.current.energy, sectionEnergy(section, bar), dt),
        followed.kick === null ? null : (section?.section ?? null),
        movement.current.drop,
      );
      // The beat as movement, as much of it as the section earns, and the
      // breath held before a drop (`dropHold`). The bridge's segmentBar is
      // the start of the section djay is in; while `asHeard` is still
      // drawing the one before, it is instead where that one ends - and
      // when what follows is the drop, that is the drop's bar, exactly.
      const held = moving && heard !== null && heard.segment !== deck.segment;
      const hold =
        moving && !reduced?.matches && place?.barPhase != null && bar !== null
          ? dropHold(
              section,
              held ? null : deck.segmentBar,
              held && parseSection(deck.segment) === "Drop" ? deck.segmentBar : null,
              bar + place.barPhase / 4,
              movement.current.drop,
            )
          : 0;
      drive.current.hold = hold;
      drive.current.pulse = reduced?.matches
        ? 0
        : push * sectionBeat(section, bar) * level * movement.current.beat * (1 - hold);
      if (moving && section === null && phraseBegins(lastBar, bar) && level > 0.25) {
        drive.current.kick = 0.45 + level * 0.5;
      }
      if (followed.kick !== null) drive.current.kick = followed.kick;
      lastBar = bar;

      if (coverRef.current) coverRef.current.style.transform = `scale(${1 + flash * level * 0.03})`;

      // The beat test: a flash on every beat of the deck on air, the
      // downbeat brightest, for tuning the sound delay against the room.
      const beatBox = beatRef.current;
      if (beatBox) {
        const phase = place?.barPhase ?? null;
        const hit = phase === null ? 0 : beatFlash(phase);
        beatBox.style.setProperty("--hit", String(phase !== null && phase < 1 ? hit : hit * 0.55));
        const count = phase === null ? "" : String(Math.floor(phase) + 1);
        const label = beatBox.querySelector<HTMLElement>("[data-count]");
        if (label && label.textContent !== count) label.textContent = count;
        if (phase === null) beatBox.dataset.silent = "";
        else delete beatBox.dataset.silent;
      }
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, []);

  // The backdrop, in one of its looks: what the couple chose, or on
  // Auto one for this song, chosen once as it goes on air
  // (`backdropFor`). Worked out while rendering, against the one
  // before, rather than in an effect, so a new song's first frame
  // already has its backdrop.
  //
  // The photo wall's photographs are taken up at the same moment: new
  // ones join at the next song, when the screen is between songs and the
  // wall crosses into its new self with nobody reading over it - or at
  // once with nothing on air. One the couple have hidden leaves at once,
  // whatever is playing.
  //
  // Leaving backdrops or looks out of Auto changes nothing on screen
  // unless the one up is among them, when it goes at once rather than
  // at the next song. Only an exclusion counts: an album shrinking below
  // a wall's worth mid-song still leaves the song its backdrop.
  const [shown, setShown] = useState<{
    choice: BackdropChoice;
    songKey: string | null;
    album: Album;
    look: LookRef;
  }>(() => ({
    choice,
    songKey,
    album,
    look: backdropFor({ choice, songKey, bpm: scene.bpm, previous: null, albumSize: album.length, excluded }),
  }));
  const songChanged = shown.choice !== choice || shown.songKey !== songKey;
  const albumChanged = shown.album !== album && (songKey === null || shown.album.some((id) => !album.includes(id)));
  // Out of the pool because it was left out - and only while the pool has
  // something else, or a stored list leaving everything out would re-pick forever.
  const leftOut =
    choice === "auto" && isLeftOut(shown.look, excluded) && !autoPool(excluded, album.length).includes(shown.look);
  if (songChanged || albumChanged || leftOut) {
    setShown({
      choice,
      songKey,
      album,
      // A hidden photograph mid-song changes the wall, never which
      // backdrop the song has - unless it was the last one there was.
      look:
        songChanged || leftOut || songKey === null
          ? backdropFor({ choice, songKey, bpm: scene.bpm, previous: shown.look, albumSize: album.length, excluded })
          : backdropOf(shown.look) === "photos" && album.length === 0
            ? roomLook("starfield")
            : shown.look,
    });
  }

  const view = seen.lines === lines ? seen.view : NO_VIEW;
  const cover = entry?.status === "ready" ? entry.cover : null;
  const singing = lines !== null && (view.current || view.upcoming) && rested === songKey;
  const mode = !drawn ? "idle" : singing ? "lyrics" : "song";

  // The album between the song card and the corner, flown rather than
  // cross-faded: down into the corner as the words start, back up if they
  // stop mid-song. Only for the same song - a new one's cover must not
  // fly out of the last one's place - and only from a place that has been
  // on screen: the card shows for a blink while a song's words load, and
  // an album flying out of a card nobody saw comes from nowhere.
  const was = useRef({ mode, songKey, since: 0 });
  useLayoutEffect(() => {
    const before = was.current;
    const now = performance.now();
    was.current = { mode, songKey, since: now };
    if (before.songKey !== songKey || now - before.since < SEEN_MS || !stageRef.current) return;
    const card = coverRef.current?.querySelector<HTMLElement>(".dj-screen-cover-art");
    const corner = nowRef.current?.querySelector<HTMLElement>(".dj-screen-now-art");
    if (!card || !corner) return;
    if (before.mode === "song" && mode === "lyrics") return flyCover(stageRef.current, card, corner);
    if (before.mode === "lyrics" && mode === "song") return flyCover(stageRef.current, corner, card);
  }, [mode, songKey]);

  return (
    <div
      ref={stageRef}
      className="dj-screen-stage"
      data-idle={idle ? "" : undefined}
      data-mode={mode}
      data-beat-test={beatTest.on ? "" : undefined}
    >
      <div className="dj-screen-room" aria-hidden>
        {settled && <Backdrop look={shown.look} album={shown.album} drive={drive} />}
      </div>

      {/* Everything about the song drawn, faded and scaled as one by the handover. */}
      <div ref={handoverRef} className="dj-screen-handover">
        <section className="dj-screen-layer dj-screen-idle" aria-hidden={mode !== "idle"}>
          <Welcome couple={couple} danceQr={danceQr} />
        </section>

        <section className="dj-screen-layer dj-screen-song" aria-hidden={mode !== "song"}>
          {drawn && <SongCard song={drawn} cover={cover} coverRef={coverRef} />}
        </section>

        <section className="dj-screen-layer dj-screen-lyrics" aria-hidden={mode !== "lyrics"} aria-live="off">
          {lines && <Reel key={songKey} lines={lines} view={view} />}
        </section>

        {/* Mounted with the song, not with the words, so the album has somewhere to fly to and from. */}
        {drawn && <NowPlaying song={drawn} cover={cover} shown={mode === "lyrics"} nowRef={nowRef} />}
        {/* Announced as the mix begins, and gone with the song going out. */}
        {mode !== "idle" && scene.comingIn && <ComingIn song={scene.comingIn} />}
      </div>
      {mode !== "idle" && danceQr && <QrCorner danceQr={danceQr} />}
      {mode !== "idle" && <Mark couple={couple} />}

      {beatTest.on && <BeatTest boxRef={beatRef} delayMs={beatTest.delayMs} />}

      <Status reachable={reachable} bridge={scene.bridge} djay={scene.djay} song={scene.song} />
      <FullScreenHint />
    </div>
  );
}

/**
 * The lines around the one being sung, as a reel: the line on screen
 * large, the one before shrinking away above, the next waiting small
 * below. Each line keeps its element as it moves from waiting to sung to
 * gone, keyed by its place in the song, so it glides between the three
 * rather than being redrawn - and the glide is transform and opacity
 * alone, so it stays on the compositor over a shader that is redrawing
 * the screen every frame.
 *
 * Every line is set at the full size and scaled down when it is not the
 * one being sung. Its slot is measured from the real heights after each
 * change, because a long line wraps to two and its neighbours have to
 * make room.
 */
function Reel({ lines, view }: { lines: LyricLine[]; view: LyricView }) {
  const box = useRef<HTMLDivElement>(null);
  const shown = [-2, -1, 0, 1, 2]
    .map((offset) => ({ offset, at: view.index + offset }))
    .filter(({ at }) => at >= 0 && at < lines.length);

  useLayoutEffect(() => {
    const items = new Map<number, HTMLElement>();
    box.current?.querySelectorAll<HTMLElement>("[data-offset]").forEach((el) => {
      items.set(Number(el.dataset.offset), el);
    });
    const SMALL = 0.46;
    // Relative to one line of the sung size, so a two-line line does not double it.
    // Every line is set at the sung size (and scaled), so any of them will do.
    const sample = items.values().next().value;
    if (!sample) return;
    const lineHeight = parseFloat(getComputedStyle(sample).lineHeight) || sample.offsetHeight;
    const gap = lineHeight * 0.42;
    const height = (offset: number) => (items.get(offset)?.offsetHeight ?? 0) * (offset === 0 ? 1 : SMALL);
    // Out from the centre in both directions, each line a gap past the last.
    let below = height(0) / 2;
    let above = height(0) / 2;
    for (const offset of [0, 1, 2, -1, -2]) {
      const el = items.get(offset);
      if (!el) continue;
      let y = 0;
      if (offset > 0) {
        y = below + gap + height(offset) / 2;
        below = y + height(offset) / 2;
      } else if (offset < 0) {
        y = -(above + gap + height(offset) / 2);
        above = -y + height(offset) / 2;
      }
      el.style.setProperty("--y", `${y}px`);
    }
  });

  return (
    <div ref={box} className="dj-screen-reel">
      {shown.map(({ offset, at }) => {
        const line = lines[at];
        const role =
          offset === 0 ? (view.current ? "sung" : "gone") : offset === 1 ? (view.upcoming || view.current ? "next" : "hidden") : offset === -1 ? "before" : "hidden";
        return (
          <p key={at} data-offset={offset} data-role={role} className="dj-screen-line dance-display">
            {line.text}
          </p>
        );
      })}
    </div>
  );
}

/**
 * How long the album takes between the song card and the corner, and how
 * it moves: easing in as well as out, so the trip reads as a move across
 * the screen rather than a jump that then settles.
 */
const FLY_MS = 1000;
/** How long the album must have sat in one place to fly from it: past its layer's fade-in delay, and then some. */
const SEEN_MS = 700;
const FLY_EASE = "cubic-bezier(0.45, 0, 0.15, 1)";

/**
 * Flies the album from where it was to where it now belongs. The two
 * places are different elements in layers that cross-fade, so a copy
 * makes the trip on top of both, while the two real ones stay hidden -
 * then the copy goes and the one at the destination is simply there.
 *
 * The copy starts the same size as where it leaves from and is scaled
 * on to where it lands: transform and opacity, like everything over the
 * shader. The corner's radius rides along, divided by the scale so it
 * lands matching the corner's own rather than shrunk to a point - a
 * repaint of one small square, for under a second, at a change of scene.
 *
 * Returns the clean-up, so a change mid-flight starts again from where
 * things now are rather than finishing a trip that no longer applies.
 */
function flyCover(stage: HTMLElement, from: HTMLElement, to: HTMLElement): (() => void) | undefined {
  if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return undefined;
  const start = from.getBoundingClientRect();
  const end = to.getBoundingClientRect();
  if (!start.width || !end.width) return undefined;
  const scale = end.width / start.width;

  const copy = from.cloneNode(true) as HTMLElement;
  copy.classList.add("dj-screen-flyer");
  copy.setAttribute("aria-hidden", "true");
  Object.assign(copy.style, {
    left: `${start.left}px`,
    top: `${start.top}px`,
    width: `${start.width}px`,
    height: `${start.height}px`,
  });
  stage.appendChild(copy);

  // A radius in pixels is scaled with the box, so it is set to land on
  // the destination's own; a round one (the mirror ball) scales true.
  const fromRadius = getComputedStyle(from).borderTopLeftRadius;
  const toRadius = getComputedStyle(to).borderTopLeftRadius;
  const radii =
    fromRadius.endsWith("px") && toRadius.endsWith("px")
      ? { from: fromRadius, to: `${parseFloat(toRadius) / scale}px` }
      : null;
  const flight = copy.animate(
    [
      { transform: "none", ...(radii && { borderRadius: radii.from }) },
      {
        transform: `translate(${end.left - start.left}px, ${end.top - start.top}px) scale(${scale})`,
        ...(radii && { borderRadius: radii.to }),
      },
    ],
    { duration: FLY_MS, easing: FLY_EASE, fill: "forwards" },
  );
  const hidden = [from, to].map((el) =>
    el.animate([{ opacity: 0 }, { opacity: 0 }], { duration: FLY_MS, fill: "forwards" }),
  );
  const land = () => {
    copy.remove();
    hidden.forEach((animation) => animation.cancel());
  };
  flight.onfinish = land;
  return () => {
    flight.onfinish = null;
    flight.cancel();
    land();
  };
}

function CoverArt({ cover, className }: { cover: string | null; className?: string }) {
  return cover ? (
    // A plain <img>: the cover is the catalogue's, on its CDN, and
    // next/image is banned in this app (see CLAUDE.md). No referrer, so
    // the CDN learns nothing about where it was shown.
    // eslint-disable-next-line @next/next/no-img-element
    <img src={cover} alt="" referrerPolicy="no-referrer" decoding="async" className={className} />
  ) : (
    <MirrorBall className={className} />
  );
}

/** Between the words: the song itself, large. */
function SongCard({
  song,
  cover,
  coverRef,
}: {
  song: ScreenSong;
  cover: string | null;
  coverRef: RefObject<HTMLDivElement | null>;
}) {
  const words = songAsShown(song);
  return (
    <div className="dj-screen-card">
      <div ref={coverRef} className="dj-screen-card-cover">
        <CoverArt cover={cover} className="dj-screen-cover-art" />
      </div>
      <div className="dj-screen-card-text">
        <p className="dj-screen-eyebrow">Now playing</p>
        <h1 className="dj-screen-card-title dance-display">{words.title}</h1>
        {words.artist && <p className="dj-screen-card-artist">{words.artist}</p>}
      </div>
    </div>
  );
}

/** Under the words: what they belong to. */
function NowPlaying({
  song,
  cover,
  shown,
  nowRef,
}: {
  song: ScreenSong;
  cover: string | null;
  shown: boolean;
  nowRef: RefObject<HTMLDivElement | null>;
}) {
  // Shown and hidden by the stage's mode in CSS; hidden from a screen
  // reader with it, since the song card is saying the same thing.
  const words = songAsShown(song);
  return (
    <div ref={nowRef} className="dj-screen-corner dj-screen-now" aria-hidden={!shown}>
      <CoverArt cover={cover} className="dj-screen-now-art" />
      <div className="dj-screen-now-text min-w-0">
        <p className="dj-screen-now-title dance-display">{words.title}</p>
        {words.artist && <p className="dj-screen-now-artist">{words.artist}</p>}
      </div>
    </div>
  );
}

function ComingIn({ song }: { song: ScreenSong }) {
  return (
    <p className="dj-screen-coming">
      <span className="dj-screen-eyebrow">Coming in</span> {describeSong(songAsShown(song))}
    </p>
  );
}

function QrCorner({ danceQr }: { danceQr: string }) {
  return (
    <figure className="dj-screen-corner dj-screen-qr">
      <span
        aria-hidden
        className="dj-screen-qr-code"
        // Markup from the qrcode package, built on the server from our
        // own URL: nothing a guest wrote is in it.
        dangerouslySetInnerHTML={{ __html: danceQr }}
      />
      <figcaption>
        <span className="dj-screen-qr-title dance-display">Choose the next song</span>
        <span className="dj-screen-qr-hint">Scan to ask and vote</span>
      </figcaption>
    </figure>
  );
}

/**
 * Whose night this is, in the top corner while a song is on: the
 * duogram, as the sidebar and the wall carry it. The welcome names the
 * couple large between songs; this keeps the mark up once the words take
 * the screen, so a projector showing lyrics reads as part of the wedding
 * rather than as somebody's karaoke software.
 */
function Mark({ couple }: { couple: { a: string; b: string } }) {
  return (
    <div className="dj-screen-mark">
      <Duogram a={couple.a} b={couple.b} tone="light" size="inherit" />
    </div>
  );
}

/** Before the first song, and whenever nothing is on air. */
function Welcome({ couple, danceQr }: { couple: { a: string; b: string }; danceQr: string | null }) {
  return (
    <div className="dj-screen-welcome">
      <MirrorBall className="dj-screen-welcome-ball" />
      <h1 className="dj-screen-welcome-names">
        {couple.a} <span className="dj-screen-amp">&amp;</span> {couple.b}
      </h1>
      {danceQr && (
        <figure className="dj-screen-welcome-qr">
          <span
            aria-hidden
            className="dj-screen-qr-code"
            // As above: our own URL, rendered on the server.
            dangerouslySetInnerHTML={{ __html: danceQr }}
          />
          <figcaption>
            <span className="dj-screen-welcome-qr-title dance-display">Choose the next song</span>
            <span className="dj-screen-qr-hint">Scan to ask for one and vote on what plays</span>
          </figcaption>
        </figure>
      )}
    </div>
  );
}

/**
 * Said only when something is wrong, and only to whoever is at the
 * screen's computer: small, at the foot, and gone the moment it is fixed.
 * A room should never read setup instructions off a projector, so it
 * hides with the cursor once nobody is touching it - except when nothing
 * at all is coming through, which is worth seeing from across the room.
 */
function Status({
  reachable,
  bridge,
  djay,
  song,
}: {
  reachable: boolean;
  bridge: boolean;
  djay: boolean;
  song: ScreenSong | null;
}) {
  let message: string | null = null;
  let loud = false;
  if (!reachable) {
    message = "Cannot reach the wedding app. Check this screen's internet connection, or reload and sign in again.";
    loud = true;
  } else if (!bridge) {
    message = "Waiting for the DJ bridge. Is it running on the DJ laptop?";
    loud = true;
  } else if (!djay) {
    message = song
      ? "djay is not sending its decks, so the words cannot follow the song. Turn on OSC in djay (Settings > Advanced)."
      : "djay is not sending its decks. Turn on OSC in djay (Settings > Advanced).";
  }
  if (!message) return null;
  return (
    <p className="dj-screen-status" data-loud={loud ? "" : undefined} role="status">
      {message}
    </p>
  );
}

/**
 * The beat test, over everything: a wash of light on every beat of the
 * song on air and the beat's number, the downbeat brightest. Up while the
 * couple are setting the sound delay in the planner, so they can move it
 * until the flash lands with the kick drum in the room. Written to by the
 * frame loop (`--hit`, the count, and `data-silent` while nothing is
 * playing), never re-rendered per beat. The words and the song are hidden
 * while it is up: it is a few minutes of setting up, and a count over a
 * line of lyrics is two things to read at once.
 */
function BeatTest({ boxRef, delayMs }: { boxRef: RefObject<HTMLDivElement | null>; delayMs: number }) {
  return (
    <div ref={boxRef} className="dj-screen-beat" data-silent="" aria-hidden>
      <span data-count className="dj-screen-beat-count dance-display" />
      <p className="dj-screen-beat-note">
        <span className="dj-screen-beat-waiting">Beat test: play a song to see its beat</span>
        <span className="dj-screen-beat-going">Beat test</span> · sound delay{" "}
        <span className="figures">{delayMs > 0 ? `+${delayMs}` : delayMs} ms</span>
      </p>
    </div>
  );
}

/** A projector wants the page full screen, and the person setting it up wants to know how. */
function FullScreenHint() {
  const [full, setFull] = useState(false);
  useEffect(() => {
    const toggle = () => {
      if (document.fullscreenElement) void document.exitFullscreen();
      else void document.documentElement.requestFullscreen().catch(() => {});
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "f" && !event.metaKey && !event.ctrlKey && !event.altKey) toggle();
    };
    const onChange = () => setFull(Boolean(document.fullscreenElement));
    window.addEventListener("dblclick", toggle);
    window.addEventListener("keydown", onKey);
    document.addEventListener("fullscreenchange", onChange);
    return () => {
      window.removeEventListener("dblclick", toggle);
      window.removeEventListener("keydown", onKey);
      document.removeEventListener("fullscreenchange", onChange);
    };
  }, []);
  return (
    <p className="dj-screen-hint" aria-hidden>
      {full ? "Press F or double-click to leave full screen" : "Press F or double-click for full screen"}
    </p>
  );
}
