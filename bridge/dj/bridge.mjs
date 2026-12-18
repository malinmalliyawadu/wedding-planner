#!/usr/bin/env node
import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { canControl, djayDriver, probe } from "./djay.mjs";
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
 *   - `cue`  : load this request onto djay's idle deck, report how it went
 *              (one djay cannot find is dropped; whoever wanted it asks again)
 *   - `skip` : the song on air was voted off - press the media key's
 *              next-track, or have the driver skip if that does not take
 *   - `effects`: the couple pressed an effect in the planner - play it in
 *              djay at once, over MIDI (midi.mjs, fx.config.json)
 *
 * and tells the app what is on air whenever that changes. It reports what
 * it sees rather than what it did, so the DJ can take over at any moment
 * and the queue follows. What is on air comes from djay itself, over OSC
 * (osc.mjs), which also says which deck is idle and whether a request
 * landed; until OSC knows, from macOS's own Now Playing (nowplaying.mjs);
 * only without either does the driver read djay's decks.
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
 * When the time left is not known, a request waiting on the idle deck is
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
 * either taken at once or not at all, so its wait is short when Now
 * Playing will show the change; without it the driver has to read the
 * decks to see the song go, which takes a look of its own. A skip by the
 * driver includes the driver finding the button.
 */
const SKIP_RETRY_MS = { key: 8 * 1000, blindKey: 30 * 1000, driver: 20 * 1000 };
const SKIP_ATTEMPTS = 3;
/**
 * How long a request waits for a mix to finish before going to the driver
 * anyway, with no deck named. A mix takes about twenty seconds; anything
 * much longer is someone mixing by hand with both decks running, and the
 * driver can judge that for itself.
 */
const CUE_WAIT_MS = 60 * 1000;
/**
 * How long after a cue the bridge waits for djay to say a deck loaded it.
 * `loaded` comes about a second and a half after the title.
 */
const CUE_CHECK_MS = 6 * 1000;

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

async function api(method, body, { timeoutMs = 10_000 } = {}) {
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
          ? "WARNING: this terminal cannot send keys or clicks, so no request can be cued. System Settings > Privacy & Security > Device Control and Data Access (Accessibility before macOS 27): turn on this terminal app, then quit and reopen it."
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
   * what names the idle deck for a cue and checks the cue landed.
   */
  let osc = null;
  /** Whether a live source says what is on air, so job readings are not needed. */
  const liveOnAir = () => Boolean(native) || Boolean(osc?.knowsOnAir());
  /** The newest live reading, not yet known to have reached the app. */
  let liveLatest;
  let liveFlushing = false;
  /** A request held back while a mix finishes: { id, since }. */
  let cueHeld = null;
  /** When the decks were last read, for drivers that read them on a timer. */
  let lastWatch = 0;
  /** A look at the decks is under way. */
  let watching = false;
  /** When the newest reading reported so far was taken. */
  let lastSeenAt = 0;
  /** When the song on air should end, from the time left on it; null when not known. */
  let endsAt = null;
  /** A request is on the idle deck and has not been seen on air yet. */
  let awaitingAir = false;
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
    // The deck only changes over by mixing into the idle one, which is
    // where the request was, so any change means it has come on.
    awaitingAir = false;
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

  function nextJob(ins) {
    if (ins.skip) {
      // The key has been pressed (keySkip) and the song is still on: the
      // driver does it the long way.
      const tried = skips.get(ins.skip.id);
      // A mix under way is the skip taking: the song goes off air when the
      // crossfader passes halfway, which can be after the wait below.
      const mixing = osc?.mixing() ?? false;
      if (tried && !mixing && tried.count < SKIP_ATTEMPTS && Date.now() - tried.at > SKIP_RETRY_MS[tried.how]) {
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
    if (ins.cue) {
      const song = ins.cue;
      const target = cueTarget(song);
      if (target === null) return null;
      return async () => {
        log(`cue: ${describe(song)}${target.deck ? ` (deck ${target.deck} is idle)` : ""}`);
        const startedAt = Date.now();
        const onAirDeck = osc?.onAirDeck() ?? null;
        let result = await driver.cue(song, { deck: target.deck });
        if (result.ok) result = await checkLanded(result, { startedAt, onAirDeck });
        if (result.ok) log("  on the deck");
        else log(`  not added, dropped from the queue: ${result.note}`);
        await api(
          "POST",
          result.ok
            ? { type: "cued", itemId: song.id }
            : { type: "cue_failed", itemId: song.id, note: result.note },
        );
        // What was on air while it was being loaded is not the request,
        // so this comes after reporting it.
        await fromJob(result);
        if (result.ok) awaitingAir = true;
      };
    }
    return null;
  }

  /**
   * Which deck a request should go onto, `{ deck }` with null for "let
   * the driver judge"; or null for "not yet": OSC says a mix is under way
   * or a deck has only just come free, and Automix is about to load its
   * own pick onto it. Held at most CUE_WAIT_MS, then handed over anyway.
   */
  function cueTarget(song) {
    const target = osc ? osc.cueTarget() : { deck: null };
    if (!target.wait) {
      cueHeld = null;
      return target;
    }
    const now = Date.now();
    if (cueHeld?.id !== song.id) {
      cueHeld = { id: song.id, since: now };
      log(`cue: ${describe(song)} waits: ${target.wait}`);
    }
    if (now - cueHeld.since < CUE_WAIT_MS) return null;
    log(`cue: ${describe(song)} has waited ${CUE_WAIT_MS / 1000}s; the driver will pick the deck`);
    cueHeld = null;
    return { deck: null };
  }

  /**
   * Whether djay says a deck loaded something once the driver said it
   * had. A cue that changed nothing - the keystroke driver cannot see, and
   * Claude can misjudge - is a failed cue, and the request is dropped now
   * rather than two songs later. The title is not compared: the catalogue
   * djay searches and the one guests pick from spell songs differently,
   * and a typed request may not spell it at all.
   */
  async function checkLanded(result, { startedAt, onAirDeck }) {
    if (!osc?.live()) return result;
    const deadline = Date.now() + CUE_CHECK_MS;
    let loads = [];
    for (;;) {
      loads = osc.loadsSince(startedAt);
      if (loads.some((load) => load.deck !== onAirDeck) || Date.now() > deadline) break;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    if (onAirDeck !== null && loads.some((load) => load.deck === onAirDeck)) {
      log(`  WARNING: deck ${onAirDeck}, the one on air, loaded a track during the cue`);
    }
    const landed = loads.filter((load) => load.deck !== onAirDeck).at(-1);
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
      const job = busy ? null : nextJob(ins);
      if (job) {
        busy = true;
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
