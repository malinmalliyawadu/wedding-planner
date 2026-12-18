#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { canControl, djayDriver, keysRefused, pressLoadKey, probe } from "./djay.mjs";
import { fakeDriver } from "./fake.mjs";
import { nativeNowPlaying, pressNextTrackKey } from "./nowplaying.mjs";
import { loadFxConfig, openFxPort } from "./midi.mjs";
import { djayOsc } from "./osc.mjs";
import { SEND_TIMEOUT_MS, relayScreen } from "./screen.mjs";

/**
 * The DJ bridge: the wedding app's dance floor, played through djay Pro.
 *
 * Runs on the Mac running djay. Every few seconds it asks the app what to
 * do (`GET /api/dj/bridge`) and does it:
 *
 *   - `cue`  : load this request onto djay's idle deck, so Automix plays
 *              it next, and report how it went (one djay cannot find is
 *              dropped; whoever wanted it asks again). Automix plays the
 *              couple's Wedding playlist between requests, so djay never
 *              runs dry and only one request is ever in djay at a time
 *   - `skip` : the song on air was voted off - press the media key's
 *              next-track once no mix is running and djay has a next
 *              song loaded, or have the driver skip if that does not take
 *   - `effects`: the couple pressed an effect in the planner - play it in
 *              djay at once, over MIDI (midi.mjs, fx.config.json)
 *
 * and tells the app what is on air whenever that changes. It reports what
 * it sees rather than what it did, so the DJ can take over at any moment
 * and the queue follows. What is on air comes from djay itself, over OSC
 * (osc.mjs), which also says which deck is idle, whether a request
 * landed on it, whether anything was loaded over it, and whether Automix
 * has stopped; until OSC knows the song, from macOS's own Now Playing
 * (nowplaying.mjs); only without either does the driver read djay's decks.
 *
 * A request is loaded only while no mix is running: measured on 6.0.2, a
 * load onto the deck coming in replaces the song the room is starting to
 * hear and plays it from the top. Between mixes a load always held - a
 * minute before Automix's own mix, seconds after next-track, half a
 * minute before the end - and Automix mixed into it and then refilled the
 * deck it freed from the playlist.
 *
 * If Automix switches itself off (the playlist ran out, or someone
 * stopped it), the song on air is followed by silence. OSC shows it as
 * the idle deck staying empty; the bridge then tells the app (which takes
 * back what it thought djay held) and starts Automix again.
 *
 * Usage:
 *   node bridge.mjs            run the bridge
 *   node bridge.mjs probe      print what accessibility can see in djay
 *
 * Settings come from the environment, or from a `.env` file beside this
 * script (copy `.env.example`), so the night's command is just the first
 * line above. A variable already set in the shell wins over the file.
 *
 * While it runs on a Mac, the bridge keeps the machine awake itself
 * (`caffeinate`, released when the bridge exits): a laptop that sleeps
 * through the first dance takes the queue with it. DJ_KEEP_AWAKE=0 to
 * turn that off.
 *
 * Settings:
 *   WEDDING_URL          the app, e.g. https://wedding.example.com
 *   DJ_BRIDGE_TOKEN      the same value as on the server
 *   DJ_DRIVER            claude (default): Claude operates djay by computer
 *                        use (claude.mjs; needs `npm install` here once);
 *                        keys: fixed keyboard shortcuts (djay.mjs);
 *                        fake: a pretend djay, for rehearsing
 *   ANTHROPIC_API_KEY    for the claude driver
 *   DJ_CLAUDE_MODEL      claude driver: opus (default) or sonnet, which
 *                        is quicker and cheaper
 *   DJ_NOW_PLAYING       native (default): what is on air comes from macOS
 *                        Now Playing, via `media-control` (brew install
 *                        media-control); driver: the driver reads the decks
 *   DJ_NOW_PLAYING_BUNDLE  whose Now Playing counts (default com.algoriddim.)
 *   DJ_OSC_PORT          where to listen for djay's OSC (default 10000, djay's
 *                        own default); DJ_OSC=0 to not listen at all
 *   DJ_SCREEN            0 to not send djay's decks to the app for the lyrics
 *                        screen (screen.mjs)
 *   DJ_WATCH_SECONDS     claude driver, without OSC or Now Playing: how often it
 *                        reads the decks (default 30)
 *   DJ_WATCH_FAST_SECONDS  how often instead as a song is due to end, or
 *                        while a request waits and the time left is not
 *                        known (default 5)
 *   DJ_WATCH_LEAD_SECONDS  how long before a song's end to start looking
 *                        often: Automix mixes out before the end (default 20)
 *   DJ_APP               claude driver: djay's app name, if the first running
 *                        app whose name starts with "djay" is the wrong one
 *   DJ_CONFIG            path to the djay config (default ./djay.config.json)
 *   DJ_POLL_MS           how often to ask (default 3000)
 *   DJ_KEEP_AUTOMIX      0 to never start Automix again when it stops,
 *                        for a DJ mixing by hand (default: start it)
 *   FAKE_SONG_SECONDS    the fake driver's song length (default 20)
 *   DJ_KEEP_AWAKE        0 to let the Mac sleep (default: keep it awake)
 */

const here = dirname(fileURLToPath(import.meta.url));
loadEnvFile(join(here, ".env"));

/**
 * KEY=value lines from a `.env` file into the environment, without
 * overwriting anything already set. Blank lines and # comments are
 * skipped and one layer of matching quotes is taken off a value. Written
 * out rather than leaning on Node's own loader, which arrived late in
 * Node 20 and differs between versions.
 */
function loadEnvFile(path) {
  if (!existsSync(path)) return;
  for (const raw of readFileSync(path, "utf8").split(/\r?\n/)) {
    const line = raw.trim();
    if (line === "" || line.startsWith("#")) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!match) continue;
    const [, key, rawValue] = match;
    const value = /^(["']).*\1$/.test(rawValue) ? rawValue.slice(1, -1) : rawValue;
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

/**
 * Hold off sleep for as long as this process lives. `caffeinate -w` exits
 * by itself when the bridge does, however it ends, so nothing is left
 * holding the Mac awake afterwards.
 */
function keepAwake() {
  if (process.platform !== "darwin" || process.env.DJ_KEEP_AWAKE === "0") return;
  const child = spawn("caffeinate", ["-dis", "-w", String(process.pid)], { stdio: "ignore" });
  child.on("error", () => log("could not start caffeinate: the Mac may sleep"));
  child.unref();
  log("keeping the Mac awake while the bridge runs");
}
const POLL_MS = Number(process.env.DJ_POLL_MS ?? 3000);
/**
 * How often to read the decks around a change of song. Every look reads
 * the time left as well as the title, so the bridge knows when the song
 * on air is due to end and looks often from a little before then until it
 * sees the next one: guests' phones show the new song within seconds, and
 * the app can hand over the next request as soon as this one is on air.
 * The rest of the song is read at the slow rate, which only has to catch
 * the DJ changing things by hand.
 *
 * When the time left is not known, a request first in djay's line is
 * the reason to look often instead, as before.
 */
const WATCH_FAST_MS = Number(process.env.DJ_WATCH_FAST_SECONDS ?? 5) * 1000;
/** Automix starts mixing out before the end, so the fast looks start this long before it. */
const WATCH_LEAD_MS = Number(process.env.DJ_WATCH_LEAD_SECONDS ?? 20) * 1000;
/**
 * How long past its expected end a song is watched at the fast rate. Each
 * look re-reads the time left, so this only matters when that stops being
 * readable - it keeps a stale estimate from looking every five seconds
 * all night.
 */
const WATCH_OVERRUN_MS = 60 * 1000;
/**
 * Skip again if the song is still on this long after. The media key is
 * taken at once or not at all, but djay's Mix Now waits for the next
 * phrase before it starts mixing - measured at up to ten seconds - and the
 * song goes off air partway through the mix, so even a key that took
 * shows nothing for a while. Without Now Playing or OSC the driver has to
 * read the decks to see the song go, which takes a look of its own. A
 * skip by the driver includes the driver finding the button.
 */
const SKIP_RETRY_MS = { key: 20 * 1000, blindKey: 30 * 1000, driver: 20 * 1000 };
const SKIP_ATTEMPTS = 3;
/**
 * How long the bridge waits for djay to say a deck loaded something,
 * after a load or after Automix is started again. `loaded` comes about a
 * second and a half after the title.
 */
const CUE_CHECK_MS = 6 * 1000;
/**
 * How long a load already under way waits for a mix to finish before it
 * gives up. A mix takes about twenty seconds; past this it is someone
 * mixing by hand, and the request is handed back to be tried again.
 */
const CALM_MAX_MS = 60 * 1000;
/**
 * How many loads one cue may press. The second is for putting right the
 * first: the shortcut landing in the wrong list (it loads whatever that
 * list has selected), or djay showing nothing new on the deck. More than
 * that is the song's own problem, not a slip.
 */
const LOADS_PER_CUE = 2;
/**
 * How many times a request may be loaded over (`cue_lost`) before it is
 * given up on as unavailable. Once is someone at the laptop loading their
 * own pick; again and again is something in djay fighting the bridge, and
 * each try costs a cue job.
 */
const LOSSES_PER_REQUEST = 3;
/** After a load had to wait for djay (nothing playing yet), how long before the next try. */
const LATER_MS = 15 * 1000;
/**
 * How long a skip waits for a mix to finish before the key is pressed
 * anyway. Pressed during a mix, djay's Mix Now only hurries the mix along:
 * the song coming in stays on, which is the one the floor voted off when
 * two skips come in a row. A mix takes about twenty seconds; past this
 * it is someone mixing by hand.
 */
const SKIP_WAIT_MS = 60 * 1000;
/** After a failed attempt to start Automix again, how long before the next. */
const RESTART_RETRY_MS = 60 * 1000;
/** After macOS refused keystrokes, how long before a cue is tried again. */
const KEYS_RETRY_MS = 60 * 1000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function log(...parts) {
  console.log(new Date().toISOString().slice(11, 19), ...parts);
}

function required(name) {
  const value = process.env[name];
  if (!value) {
    console.error(`${name} is not set. Put it in bridge/dj/.env (see .env.example).`);
    process.exit(1);
  }
  return value;
}

/**
 * Plays the effects in an answer. Every answer carries any that are
 * waiting, the POSTs' as much as the polls', and the app hands each out
 * once only, so whichever answer has them must play them.
 */
let playEffects = () => {};

/** The most of a failed cue's reason the app keeps; longer is cut here too. */
const MAX_NOTE = 500;

async function api(method, body, { timeoutMs = 10_000 } = {}) {
  if (typeof body?.note === "string" && body.note.length > MAX_NOTE) {
    body = { ...body, note: `${body.note.slice(0, MAX_NOTE - 1)}…` };
  }
  const base = required("WEDDING_URL").replace(/\/$/, "");
  const response = await fetch(`${base}/api/dj/bridge`, {
    method,
    headers: {
      Authorization: `Bearer ${required("DJ_BRIDGE_TOKEN")}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(timeoutMs),
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(`${response.status}: ${payload.error ?? "no reason given"}`);
  if (Array.isArray(payload.effects) && payload.effects.length > 0) playEffects(payload.effects);
  return payload;
}

const describe = (song) => (song.artist ? `${song.title} - ${song.artist}` : song.title);
const sameAir = (a, b) =>
  (a === null && b === null) ||
  (a !== null && b !== null && a.title === b.title && (a.artist ?? null) === (b.artist ?? null));

async function main() {
  if (process.argv[2] === "probe") {
    const config = JSON.parse(await readFile(process.env.DJ_CONFIG ?? join(here, "djay.config.json"), "utf8"));
    try {
      console.log(await probe(config.app ?? "djay Pro"));
    } catch (error) {
      // To the screen, not into the file the output is usually redirected to.
      console.error(error.message.replace(/^.*(execution error|Error): /, "").replace(/ \(-\d+\)$/, ""));
      process.exit(1);
    }
    return;
  }

  // Say what is missing now, not on the first poll three seconds in.
  required("WEDDING_URL");
  required("DJ_BRIDGE_TOKEN");

  const driverName = process.env.DJ_DRIVER ?? "claude";
  let driver;
  if (driverName === "fake") {
    driver = fakeDriver({ songSeconds: Number(process.env.FAKE_SONG_SECONDS ?? 20), log });
  } else if (driverName === "keys" || driverName === "djay") {
    driver = await djayDriver(process.env.DJ_CONFIG ?? join(here, "djay.config.json"));
  } else if (driverName === "claude") {
    // Loaded only here, so the other drivers need nothing installed.
    const { claudeDriver } = await import("./claude.mjs").catch((error) => {
      if (error.code === "ERR_MODULE_NOT_FOUND") {
        console.error("The Claude driver needs its package: run `npm install` in bridge/dj.");
        process.exit(1);
      }
      throw error;
    });
    driver = await claudeDriver({
      app: process.env.DJ_APP || undefined,
      log,
      watchSeconds: Number(process.env.DJ_WATCH_SECONDS ?? 30),
      model: process.env.DJ_CLAUDE_MODEL || undefined,
    }).catch((error) => {
      console.error(error.message);
      process.exit(1);
    });
  } else {
    console.error(`DJ_DRIVER must be claude, keys or fake, not "${driverName}".`);
    process.exit(1);
  }

  keepAwake();
  log(`bridge up: driver ${driver.name}, polling every ${POLL_MS}ms`);
  // Said now, before a guest's request is the thing that finds out.
  // Carried on regardless: what is on air and the media key's skip still
  // work, and the planner can mark songs by hand.
  if (process.platform === "darwin" && driverName !== "fake") {
    const allowed = await canControl();
    if (allowed !== true) {
      log(
        allowed === false
          ? "WARNING: this terminal may not be allowed to send keys or clicks, and then no request can be cued. System Settings > Privacy & Security > System & App Protection Override (Accessibility before macOS 27): turn on this terminal app, then quit and reopen it."
          : `WARNING: could not check whether this terminal can send keys or clicks: ${allowed}`,
      );
    }
  }

  /** What we last told the app was on air (undefined: never said). */
  let reported;
  /** Skip attempts per item: { at, count, how }, how being "key", "blindKey" or "driver". */
  const skips = new Map();
  /**
   * macOS Now Playing, when it can be read. Then it says what is on air
   * unless OSC does: the driver's own readings - a look at the decks, the
   * line at the end of a job - are not used, because two sources that
   * spell a title differently would argue about whether the song had
   * changed.
   */
  let native = null;
  /**
   * djay's own OSC, when it is turned on. It outranks Now Playing once it
   * knows the song on air - which it only learns when a deck loads, so
   * not for the song already playing when the bridge started - and it is
   * what says which deck is idle, whether a load landed, whether
   * anything was loaded over a request, and whether Automix has stopped.
   */
  let osc = null;
  /** Whether a live source says what is on air, so job readings are not needed. */
  const liveOnAir = () => Boolean(native) || Boolean(osc?.knowsOnAir());
  /** The newest live reading, not yet known to have reached the app. */
  let liveLatest;
  let liveFlushing = false;
  /** When the decks were last read, for drivers that read them on a timer. */
  let lastWatch = 0;
  /** A look at the decks is under way. */
  let watching = false;
  /** When the newest reading reported so far was taken. */
  let lastSeenAt = 0;
  /** When the song on air should end, from the time left on it; null when not known. */
  let endsAt = null;
  /** A request is first in djay's line and has not been seen on air yet. */
  let awaitingAir = false;
  /** A skip held back (`skipWait`): { id, why, since }, since being when that reason began. */
  let skipHeld = null;
  /**
   * The request on djay's idle deck that has not come on yet: { id, song,
   * deck, at }, `at` being when djay said it loaded. Something else
   * loading onto that deck before it plays means it was loaded over
   * (`watchHeld`).
   */
  let held = null;
  /** How many times each request has been loaded over (`watchHeld`). */
  const losses = new Map();
  /** No cue before this: a load had to wait for djay (`LATER_MS`). */
  let laterUntil = 0;
  /**
   * djay has nothing to play next (OSC: the idle deck stayed empty), so
   * Automix has switched itself off, and it is started again before any
   * request is loaded.
   */
  let automixOff = false;
  /** No cue before this: macOS refused this terminal keystrokes. */
  let keysRefusedUntil = 0;
  /** When the bridge saw Automix stop. */
  let stoppedAt = 0;
  /** No attempt to start Automix again before this. */
  let restartAfter = 0;
  /** Said once per wait, not every poll. */
  let saidWaiting = "";
  const keepAutomix = process.env.DJ_KEEP_AUTOMIX !== "0";
  let wasDown = false;

  /**
   * One thing at a time touches djay - a skip, then a cue, in that order
   * of urgency; looking at the decks is kept apart (`watch`).
   * With the Claude driver one of these takes tens of seconds, so it runs
   * alongside the poll rather than inside it: the bridge keeps checking
   * in, the planner keeps showing it as connected, and the next
   * instructions are waiting when the job is done.
   */
  let busy = false;

  /**
   * A reading of the decks - from a look, or from the end of a job - into
   * the app. `onAir` undefined means it could not tell. Readings are kept
   * in the order they were *seen*, not the order they arrive: a forty-second
   * add finishes after a look that started later, and its picture of the
   * decks is the older one.
   */
  async function report(reading) {
    if (!reading || reading.onAir === undefined) return;
    const { onAir, remainingMs } = reading;
    const seenAt = reading.seenAt ?? Date.now();
    if (seenAt < lastSeenAt) return;
    lastSeenAt = seenAt;
    lastWatch = Math.max(lastWatch, seenAt);
    endsAt = onAir !== null && remainingMs !== undefined ? seenAt + remainingMs : null;
    if (reported !== undefined && sameAir(onAir, reported)) return;
    log(`on air: ${onAir ? describe(onAir) : "(nothing)"}`);
    await api("POST", { type: "on_air", song: onAir });
    reported = onAir;
    // The song on air only changes by mixing into the next one, which
    // is where the request was, so any change means it has come on.
    awaitingAir = false;
    // With OSC, only a song from the request's own deck is the request:
    // the first report after starting up is not.
    if (held && (!osc?.live() || osc.onAirDeck() === held.deck)) held = null;
  }

  /** What a job saw on air, unless OSC or Now Playing is the one saying. */
  async function fromJob(reading) {
    if (!liveOnAir()) await report(reading);
  }

  /**
   * Hands the newest live reading (OSC or Now Playing) to the app, one at
   * a time and in order. Also called on every poll, so a report the app
   * missed (it was unreachable) goes again rather than waiting for the
   * next song.
   */
  async function flushLive() {
    if (liveFlushing || liveLatest === undefined) return;
    liveFlushing = true;
    try {
      let reading;
      do {
        reading = liveLatest;
        await report(reading);
      } while (reading !== liveLatest);
    } catch (error) {
      log(`error: ${error.message}`);
    } finally {
      liveFlushing = false;
    }
  }

  /**
   * The media key, pressed the moment the app asks for a skip. It touches
   * no screen and clicks nothing, so it does not wait behind a job: a
   * forty-second add must not hold up the floor's skip. With Now Playing
   * it is pressed only while djay holds it; without media-control there
   * is no telling who does, so it is pressed anyway - on the night that
   * is djay, and if it is not, the song is still on air and the driver
   * skips it below.
   */
  function keySkip(song) {
    if (skips.has(song.id)) return;
    const wait = skipWait();
    if (wait) {
      if (skipHeld?.id !== song.id || skipHeld.why !== wait.why) {
        skipHeld = { id: song.id, why: wait.why, since: Date.now() };
        log(`skip: ${describe(song)} waits: ${wait.why}`);
      }
      if (wait.maxMs === null || Date.now() - skipHeld.since < wait.maxMs) return;
      log(`skip: ${describe(song)} has waited ${wait.maxMs / 1000}s (${wait.why}); pressing anyway`);
    }
    skipHeld = null;
    // With OSC knowing the song, a key that did nothing shows as no mix
    // starting, so it is retried as soon as with Now Playing.
    skips.set(song.id, { at: Date.now(), count: 1, how: native || osc?.knowsOnAir() ? "key" : "blindKey" });
    log(`skip: ${describe(song)}`);
    const press = native ? native.next() : mediaKey ? pressNextTrackKey(log) : Promise.resolve(false);
    void press.then((sent) => {
      if (sent) {
        log("  next-track sent");
        // Look at the decks soon rather than at the slow rate, so the app
        // hears the song has gone before the driver is sent after it.
        if (!native) lastWatch = 0;
      } else {
        // No key to press: straight to the driver, with all its tries.
        skips.set(song.id, { at: 0, count: 0, how: "driver" });
      }
    });
  }

  /**
   * Why the song on air should not be skipped yet, as `{ why, maxMs }`
   * (maxMs null: for as long as it lasts), or null when it can be. Each
   * is a way a skip pressed now lands on the wrong song, or on none:
   *
   *   - A mix is under way or just ended. Mix Now during a mix only
   *     finishes the mix, and the song coming in plays on: the second of
   *     two quick skips would be lost. Past SKIP_WAIT_MS it is someone
   *     mixing by hand, and the key is pressed anyway.
   *   - djay has nothing loaded to follow it (OSC: the idle deck is
   *     empty). Skipped then, djay picks a song of its own. Automix
   *     fills the deck within a second or two, or the bridge starts it
   *     again, and the skip goes then. Not pressed anyway after a while:
   *     a song djay chose is not what the couple or the floor asked for.
   *
   * A request waiting to be loaded is the app's to hold back
   * (`canSkip`): it does not send the skip until the request is on the
   * deck, so a skip never jumps it.
   */
  function skipWait() {
    if (osc?.mixSettling()) return { why: "the mix has to finish first", maxMs: SKIP_WAIT_MS };
    const empty = osc?.skipWait();
    if (empty) return { why: empty, maxMs: null };
    return null;
  }

  function nextJob(ins) {
    if (ins.skip) {
      // The key has been pressed (keySkip) and the song is still on: the
      // driver does it the long way.
      const tried = skips.get(ins.skip.id);
      // A mix under way is the skip taking: the song goes off air when the
      // crossfader passes halfway, which can be after the wait below. And
      // with nothing loaded to follow it, the driver would have djay pick
      // a song of its own, just as the key would.
      const mixing = osc?.mixSettling() ?? false;
      const nothingToSkipTo = Boolean(osc?.skipWait());
      if (tried && !mixing && !nothingToSkipTo && tried.count < SKIP_ATTEMPTS && Date.now() - tried.at > SKIP_RETRY_MS[tried.how]) {
        const song = ins.skip;
        return async () => {
          log(`skip, by the driver: ${describe(song)}`);
          skips.set(song.id, { at: Date.now(), count: tried.count + 1, how: "driver" });
          try {
            await fromJob(await driver.skip(song));
          } catch (error) {
            log(`  skip failed: ${error.message}`);
          }
        };
      }
    }
    // macOS refused a keystroke: every cue would fail the same way, and a
    // failed cue drops its request, so the list waits in the app instead
    // and the bridge tries again now and then.
    if (Date.now() < keysRefusedUntil) return null;
    // Automix goes again before anything is loaded: a request on the idle
    // deck with Automix off would be followed by silence all the same.
    if (automixOff) return restartJob();
    if (!ins.cue || Date.now() < laterUntil) return null;
    // With nothing playing there is no idle deck yet, and nothing for a
    // request to follow; it waits in the app.
    if (osc?.live() && osc.idleDeck() === null && !osc.mixing()) {
      return waiting(`cue: ${describe(ins.cue)} waits: nothing is playing in djay yet`);
    }
    if (!osc?.live() && !driver.seesDecks) {
      return waiting(
        `cue: ${describe(ins.cue)} waits: without djay's OSC the ${driver.name} driver cannot tell which deck is idle (turn OSC on in djay's Settings > Advanced)`,
      );
    }
    return cueJob(ins.cue);
  }

  /**
   * The one way a request reaches djay: the library's selected song loaded
   * onto the idle deck (⌘← or ⌘→), called by the driver once it has the
   * song selected. With OSC the bridge picks the deck, waits out any mix -
   * a load onto the deck coming in replaces the song the room is starting
   * to hear, and plays it from the top - and checks that djay loaded
   * something there, answering with what it loaded so the driver can tell
   * whether it was the song it selected. Without OSC it takes the driver's
   * word for which deck is idle, and cannot check.
   *
   * The mix is checked again just before the key goes, so the window for
   * Automix starting one in between is the time a keystroke takes.
   */
  async function loadOntoIdleDeck(hint) {
    const press = async (deck) => {
      try {
        // The fake djay has no keys to press; every other driver works djay.
        await (driver.pressLoad ?? pressLoadKey)(deck);
        return null;
      } catch (error) {
        return { ok: false, refused: keysRefused(error), note: `The bridge could not press the load key: ${error.message}` };
      }
    };
    if (!osc?.live()) {
      if (hint !== 1 && hint !== 2) {
        return { ok: false, note: "djay's OSC is not on, so the bridge cannot tell which deck is idle; say which deck is not playing" };
      }
      const failed = await press(hint);
      if (failed) return failed;
      log(`  loaded onto deck ${hint}, unchecked: no OSC`);
      return { ok: true, deck: hint, at: Date.now(), loaded: null };
    }
    const until = Date.now() + CALM_MAX_MS;
    let said = false;
    while (osc.idleDeck() === null || osc.mixSettling()) {
      if (Date.now() > until) {
        return { ok: false, later: true, note: osc.mixing() ? "a mix has been running for over a minute" : "nothing is playing in djay" };
      }
      if (!said) log("  waiting for the mix to finish before loading");
      said = true;
      await sleep(250);
    }
    const deck = osc.idleDeck();
    if ((hint === 1 || hint === 2) && hint !== deck) log(`  the driver took deck ${hint} for the idle one; djay says deck ${deck}`);
    const pressedAt = Date.now();
    const failed = await press(deck);
    if (failed) return failed;
    const deadline = pressedAt + CUE_CHECK_MS;
    let landed;
    while (!(landed = osc.loadsSince(pressedAt).filter((load) => load.deck === deck).at(-1)) && Date.now() < deadline) {
      await sleep(250);
    }
    if (!landed) {
      log(`  djay shows nothing new on deck ${deck}`);
      return { ok: false, deck, note: `djay's deck ${deck} shows nothing new loaded` };
    }
    log(`  djay loaded deck ${deck}: ${describe(landed)}`);
    return { ok: true, deck, at: landed.at, loaded: { title: landed.title, artist: landed.artist } };
  }

  /**
   * Puts a request on djay's idle deck. The driver finds and selects the
   * song in djay's library and calls `load` (`loadOntoIdleDeck`), at most
   * `LOADS_PER_CUE` times, and the last load is what counts: the request
   * is cued only if the driver says it is the song and djay says the deck
   * took it.
   *
   * Automix plays the couple's Wedding playlist and mixes into whatever
   * is on the idle deck when the song on air ends, then refills the deck
   * it freed from the playlist - so the request plays next and the
   * playlist carries on after it. Measured on 6.0.2 with the playlist as
   * Automix's source, a load between mixes held every time.
   *
   * Once cued it is `held` until it comes on air; anything else loading
   * onto its deck meanwhile is reported as `cue_lost` (`watchHeld`).
   */
  function cueJob(song) {
    return async () => {
      log(`cue: ${describe(song)}, onto djay's idle deck`);
      let last = null;
      let loads = 0;
      const load = async (hint) => {
        if (loads >= LOADS_PER_CUE) {
          return { ok: false, note: `already loaded ${loads} times for this request; do not try again` };
        }
        loads += 1;
        last = await loadOntoIdleDeck(hint);
        return last;
      };
      const result = await driver.cue(song, { load });
      if (handBack(song, result, last)) return;
      const ok = result.ok && last?.ok === true;
      const note = result.ok ? (last?.note ?? "the driver never loaded it") : result.note;
      if (ok) log(`  on deck ${last.deck}: plays next`);
      else log(`  not loaded, dropped from the queue: ${note}`);
      await api("POST", ok ? { type: "cued", itemId: song.id } : { type: "cue_failed", itemId: song.id, note });
      // What was on air while it was being loaded is not the request, so
      // this comes after reporting it.
      await fromJob(result);
      if (ok) {
        held = { id: song.id, song, deck: last.deck, at: last.at };
        awaitingAir = true;
      }
    };
  }

  /**
   * A cue that failed for a reason that is not the song's stays queued in
   * the app rather than being dropped: macOS refused keystrokes (cues pause
   * for `KEYS_RETRY_MS`), or djay was not ready to take a load - nothing
   * playing, or a mix that would not end (`LATER_MS`).
   */
  function handBack(song, result, last) {
    if (last?.later && !result.refused) {
      laterUntil = Date.now() + LATER_MS;
      log(`  not loaded, ${last.note}: ${describe(song)} stays on the list`);
      return true;
    }
    if (!result.refused && !last?.refused) return false;
    keysRefusedUntil = Date.now() + KEYS_RETRY_MS;
    log(
      `  WARNING: macOS refused this terminal keystrokes, so ${describe(song)} stays on the list and nothing is cued for ${KEYS_RETRY_MS / 1000}s. Allow this terminal to control the Mac (System Settings > Privacy & Security > System & App Protection Override on macOS 27.3, Accessibility before macOS 27), then quit and reopen it.`,
    );
    return true;
  }

  /** A job-less answer to `nextJob` that says once why it is waiting. */
  function waiting(why) {
    if (saidWaiting !== why) log(why);
    saidWaiting = why;
    return null;
  }

  /**
   * Starting Automix again: it switched itself off (the playlist ran out,
   * or someone stopped it) and emptied the idle deck. Starting it loads
   * the playlist's next song onto that deck, which OSC sees, and that is
   * the check. Requests wait until it is going: one loaded with Automix
   * off would be followed by silence just the same.
   */
  function restartJob() {
    if (!driver.canRestart) {
      return waiting(`WARNING: Automix has stopped in djay, and the ${driver.name} driver cannot start it: start Automix by hand`);
    }
    if (Date.now() < restartAfter) return null;
    return async () => {
      log("Automix: starting it again");
      const startedAt = Date.now();
      let result = await driver.restart();
      if (result.refused) {
        keysRefusedUntil = Date.now() + KEYS_RETRY_MS;
        log(`  WARNING: macOS refused this terminal keystrokes, so Automix stays off for ${KEYS_RETRY_MS / 1000}s. Allow this terminal to control the Mac.`);
        return;
      }
      if (result.ok) result = await checkLanded(result, startedAt);
      if (result.ok) {
        automixOff = false;
        log("  Automix is going again");
      } else {
        restartAfter = Date.now() + RESTART_RETRY_MS;
        log(`  WARNING: Automix did not start (${result.note}); start it in djay by hand. Trying again in ${RESTART_RETRY_MS / 1000}s`);
      }
      await fromJob(result);
    };
  }

  /**
   * Watches for Automix having stopped: the idle deck empty for a few
   * seconds while the other plays. Only once the app has been told what is
   * on air, so a request that is in fact the song playing is not taken
   * back and cued a second time. Cleared by a successful restart, or by
   * anything loading onto a deck since - the DJ fixing it by hand. Not by
   * the idle deck merely stopping looking empty: once the last song ends
   * nothing is playing, which is not the same as having a next song.
   */
  function watchAutomix() {
    if (!osc || !keepAutomix || busy) return;
    if (automixOff) {
      if (osc.loadsSince(stoppedAt).length === 0) return;
      log("djay has a next song again");
      automixOff = false;
    }
    if (!osc.nothingNext() || !osc.knowsOnAir() || liveLatest === undefined || !sameAir(liveLatest.onAir, reported)) {
      return;
    }
    automixOff = true;
    stoppedAt = Date.now();
    restartAfter = 0;
    held = null;
    log("WARNING: djay has nothing to play after this song: Automix has switched itself off. Starting it again.");
    api("POST", { type: "automix_stopped" }).catch((error) => {
      automixOff = false;
      log(`could not tell the app Automix stopped: ${error.message}`);
    });
  }

  /**
   * Whether the request on the idle deck is still there. Anything else
   * loading onto that deck before it comes on - Automix, or the DJ by hand
   * - loaded over it, and it goes back to the app's list to be loaded
   * again (`cue_lost`), or after `LOSSES_PER_REQUEST` is given up on.
   */
  function watchHeld() {
    if (!held || !osc?.live()) return;
    const over = osc.loadsSince(held.at + 1).find((load) => load.deck === held.deck);
    if (!over) return;
    const lost = held;
    held = null;
    awaitingAir = false;
    const count = (losses.get(lost.id) ?? 0) + 1;
    losses.set(lost.id, count);
    log(`cue lost: ${describe(over)} was loaded onto deck ${lost.deck} over ${describe(lost.song)}`);
    const body =
      count >= LOSSES_PER_REQUEST
        ? { type: "cue_failed", itemId: lost.id, note: `Loaded over in djay ${count} times` }
        : { type: "cue_lost", itemId: lost.id };
    api("POST", body).catch((error) => log(`could not tell the app: ${error.message}`));
  }

  /**
   * Whether djay says a deck loaded something once Automix was started
   * again: starting it loads the playlist's next song, so a start that
   * changed nothing is a failed one.
   */
  async function checkLanded(result, startedAt) {
    if (!osc?.live()) return result;
    const deadline = Date.now() + CUE_CHECK_MS;
    let loads = [];
    for (;;) {
      loads = osc.loadsSince(startedAt);
      if (loads.length > 0 || Date.now() > deadline) break;
      await sleep(250);
    }
    const landed = loads.at(-1);
    if (!landed) {
      return { ...result, ok: false, note: "djay's decks show nothing new loaded" };
    }
    log(`  djay loaded deck ${landed.deck}: ${describe(landed)}`);
    return result;
  }

  /** Whether it is time to read the decks again. */
  function watchDue(now) {
    if (liveOnAir() || !driver.canReadDecks) return false;
    const endingNow = endsAt !== null && now >= endsAt - WATCH_LEAD_MS && now <= endsAt + WATCH_OVERRUN_MS;
    const fast = endingNow || (endsAt === null && awaitingAir);
    return now - lastWatch >= (fast ? WATCH_FAST_MS : (driver.nowPlayingEveryMs ?? 0));
  }

  function watch() {
    watching = true;
    lastWatch = Date.now();
    driver
      .nowPlaying()
      .then(report)
      .catch((error) => log(`error: ${error.message}`))
      .finally(() => {
        watching = false;
      });
  }

  // The fake driver is its own pretend djay, with nothing in Now Playing.
  const wantNative = (process.env.DJ_NOW_PLAYING ?? "native") !== "driver" && driverName !== "fake";
  if (wantNative && process.platform === "darwin") {
    native = await nativeNowPlaying({
      log,
      bundlePrefix: process.env.DJ_NOW_PLAYING_BUNDLE || undefined,
      onReading(reading) {
        // Once djay's OSC knows the song, it alone says.
        if (osc?.knowsOnAir()) return;
        liveLatest = reading;
        void flushLive();
      },
    });
  }
  if (driverName !== "fake" && process.env.DJ_OSC !== "0") {
    osc = await djayOsc({
      port: Number(process.env.DJ_OSC_PORT ?? 10000),
      log,
      onReading(reading) {
        liveLatest = reading;
        void flushLive();
      },
    });
  }
  /**
   * The lyrics screen's feed (screen.mjs), sent to the app for a screen
   * on another device: djay's decks as OSC sees them, and the song last
   * told to the app, which is the only title there is for a song already
   * playing when the bridge started. Its own loop, not the poll's: it
   * runs four times a second while a screen watches, and a job holding
   * up the poll must not hold up the words.
   */
  if (process.env.DJ_SCREEN !== "0") {
    relayScreen({
      post: (body) => api("POST", body, { timeoutMs: SEND_TIMEOUT_MS }),
      frame: () => ({ decks: osc?.screen() ?? null, song: reported ?? null }),
      log,
    });
  }
  /**
   * djay's effects, over a virtual MIDI port djay was taught to answer
   * (README.md, "Effects over MIDI"). Played the moment an answer brings
   * one, outside `busy`: MIDI touches no screen, so an effect never waits
   * behind a forty-second add. With no effects or no MIDI the bridge
   * carries on and tells the planner it has none.
   */
  let fxNames = [];
  if (process.env.DJ_FX !== "0") {
    try {
      const config = await loadFxConfig(process.env.DJ_FX_CONFIG ?? join(here, "fx.config.json"));
      if (config.effects.size > 0) {
        const fx = await openFxPort(config, { log });
        fxNames = [...config.effects.keys()];
        playEffects = (effects) => {
          for (const { name } of effects) {
            log(`effect: ${name}`);
            fx.play(name).catch((error) => log(`  effect failed: ${error.message}`));
          }
        };
        // Let go of anything held, or djay is left with a pad down.
        for (const signal of ["SIGINT", "SIGTERM"]) {
          process.on(signal, () => {
            fx.close();
            process.exit(0);
          });
        }
      }
    } catch (error) {
      log(`MIDI: no effects (${error.message})`);
    }
  }
  /** Whether the app has this laptop's list of effects since it was last reached. */
  let effectsReported = false;

  // Without media-control the ⏭ key can still be pressed, just blind.
  const mediaKey = process.platform === "darwin" && driverName !== "fake";
  if (osc && native) log("on air comes from djay's OSC, and from macOS Now Playing until OSC knows the song");
  else if (osc) log("on air comes from djay's OSC once it knows the song");
  else if (native) log("on air comes from macOS Now Playing");
  if (!native && !driver.canReadDecks) {
    log("this driver cannot read djay's decks: until OSC knows the song, mark songs on air from the planner");
  }

  for (;;) {
    try {
      const ins = await api("GET");
      if (native || osc) void flushLive();
      if (wasDown) log("app reachable again");
      wasDown = false;
      if (!effectsReported) {
        effectsReported = true;
        api("POST", { type: "effects", names: fxNames }).catch((error) => {
          effectsReported = false;
          log(`could not tell the app about the effects: ${error.message}`);
        });
      }

      if (ins.skip) keySkip(ins.skip);
      else skipHeld = null;
      watchAutomix();
      watchHeld();
      const job = busy ? null : nextJob(ins);
      if (job) {
        busy = true;
        saidWaiting = "";
        job()
          .catch((error) => log(`error: ${error.message}`))
          .finally(() => {
            busy = false;
          });
      }
      // Looking at the decks is not a job: with a driver that can look
      // without touching djay it carries on through one, so a song that
      // ends in the middle of a forty-second add is still seen to end.
      if (!watching && (driver.watchWhileBusy || !busy) && watchDue(Date.now())) watch();
    } catch (error) {
      if (!wasDown) log(`app unreachable: ${error.message}`);
      wasDown = true;
      // Said again on the way back: the app may be a new deployment.
      effectsReported = false;
    }
    await new Promise((resolve) => setTimeout(resolve, POLL_MS));
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
