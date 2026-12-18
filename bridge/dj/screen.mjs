/**
 * The lyrics screen's feed: djay's decks, sent to the app for a screen
 * on another device.
 *
 * The screen is the wedding app's `/wall/screen`, on whatever drives the
 * projector - not this laptop, because djay needs this laptop's focus
 * while Claude works it. So the decks go to the app, which pushes each
 * one straight on to the screen (the app's `dj-screen-relay.ts`): a
 * `screen` report to `/api/dj/bridge` the moment something changes - a
 * song loads, a deck starts or stops, the DJ seeks, the mix hands over -
 * and four times a second besides while a screen is watching, for the
 * meter. Every two seconds otherwise, so one that opens has something at
 * once and the app can say it is there.
 *
 * Synced lyrics need the song's position to a fraction of a second,
 * which a trip across the marquee's wifi and back cannot promise to
 * keep. So every frame says *when* it was true, in the app's clock: each
 * answer carries the app's time, the quickest recent round trip says how
 * far this Mac's clock is from it (`clockOffset`), and the screen does
 * the same sum on its side and runs the frame on from that moment. How
 * long the frame took to arrive then costs the words nothing, and in
 * between changes the frames are only a re-sync: the screen keeps time
 * on its own.
 */

/** How often a frame goes while a screen is watching, changed or not. The screen runs it on between. */
export const SEND_WATCHED_MS = 250;
/** How often the decks are looked at for a change while a screen is watching. Local, so cheap. */
export const CHECK_MS = 25;
/**
 * How far a deck's time may stray from where the last frame sent would
 * have run it on to before that is a seek (or a stop djay has not said)
 * rather than the wobble of reading it at fifty messages a second.
 */
export const SEEK_S = 0.2;
/** A tempo moved by more than this is a change: the screen runs the song on at the old one until told. */
const TEMPO_STEP = 0.003;
/** How often while none is: enough for a screen that opens to start at once. */
export const SEND_IDLE_MS = 2000;
/** Give up on a report this slow; the next has newer decks anyway. */
export const SEND_TIMEOUT_MS = 2000;
/** Recent round trips to choose the quickest from (as `CLOCK_SAMPLES` in the app). */
export const CLOCK_SAMPLES = 30;

/**
 * One round trip as a reading of the app's clock less this one: the app
 * said `serverNow` somewhere between sending and receiving, so the middle
 * is wrong by at most half the trip. Pure, for the tests; the same sum as
 * `clockSample` in the app's `dj-screen.ts`.
 */
export function clockSample(sentAt, receivedAt, serverNow) {
  return { offsetMs: serverNow - (sentAt + receivedAt) / 2, rttMs: Math.max(0, receivedAt - sentAt) };
}

/** The offset from the quickest of `samples`, or null with none. Pure. */
export function clockOffset(samples) {
  let best = null;
  for (const sample of samples) if (best === null || sample.rttMs < best.rttMs) best = sample;
  return best === null ? null : best.offsetMs;
}

const songOf = (song) => (song ? `${song.title}\u0000${song.artist ?? ""}` : "");
const deckOf = (d) => [d.deck, d.title, d.artist, d.durationS, d.playing, d.segment, d.segmentBar].join("\u0000");
const moved = (a, b) => (a === null || b === null ? a !== b : Math.abs(a - b) > TEMPO_STEP * Math.max(a, b));

/**
 * Whether `next`, looked at `elapsedMs` after `previous` was sent, says
 * something the screen could not have worked out for itself: a different
 * song or deck on air, a deck starting, stopping or seeking, a new tempo,
 * a new part of the song. A deck playing on as it was is not a change -
 * the screen runs it on - so neither is the meter. Pure, for the tests.
 */
export function frameChanged(previous, next, elapsedMs) {
  if (previous === null) return true;
  if (songOf(previous.song) !== songOf(next.song)) return true;
  const a = previous.decks;
  const b = next.decks;
  if (a === null || b === null) return a !== b;
  if (a.onAir !== b.onAir || a.mixing !== b.mixing || a.decks.length !== b.decks.length) return true;
  return b.decks.some((d, i) => {
    const was = a.decks[i];
    if (deckOf(was) !== deckOf(d) || moved(was.rate, d.rate) || moved(was.bpm, d.bpm)) return true;
    if (was.timeS === null || d.timeS === null) return was.timeS !== d.timeS;
    const expected = was.timeS + (was.playing ? (Math.max(0, elapsedMs) / 1000) * was.rate : 0);
    return Math.abs(d.timeS - expected) > SEEK_S;
  });
}

/**
 * When `frame`'s positions were true, by this Mac's clock: when djay last
 * said where its decks are (`seenAt` in osc.mjs), which is up to a packet
 * before the frame is sent. `sentAt` when the frame does not say, or says
 * something later than that. Pure, for the tests.
 */
export function trueAt(frame, sentAt) {
  const seenAt = frame?.decks?.seenAt;
  return typeof seenAt === "number" && seenAt <= sentAt ? seenAt : sentAt;
}

/**
 * Sends `frame()` to the app through `post` until stopped. `post(body)`
 * resolves to the app's answer (`{ now, watching }`) or throws.
 * `now` and `setTimer` are for the tests.
 */
export function relayScreen({ post, frame, log, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let samples = [];
  let watching = false;
  let failing = false;
  let stopped = false;
  let timer = null;
  /** The last frame sent and when, by this Mac's clock; the yardstick for a change. */
  let last = null;
  let lastAt = -Infinity;

  async function send(current) {
    const sentAt = now();
    const offset = clockOffset(samples);
    last = current;
    lastAt = sentAt;
    try {
      const answer = await post({
        type: "screen",
        at: offset === null ? null : trueAt(current, sentAt) + offset,
        frame: current,
      });
      const receivedAt = now();
      if (typeof answer?.now === "number") {
        samples = [...samples, clockSample(sentAt, receivedAt, answer.now)].slice(-CLOCK_SAMPLES);
      }
      if (failing) log("screen: the app is taking the decks again");
      failing = false;
      const nowWatching = answer?.watching === true;
      if (nowWatching !== watching) {
        log(nowWatching ? "screen: a lyrics screen is watching" : "screen: no lyrics screen watching");
      }
      watching = nowWatching;
    } catch (error) {
      if (!failing) log(`screen: could not send the decks to the app (${error.message})`);
      failing = true;
      watching = false;
      // Nothing reached the app, so nothing is the yardstick: the next
      // look sends whatever it sees once the slow interval is up.
      last = null;
    }
  }

  /**
   * One look at the decks: send if the interval is up or, while a screen
   * is watching, if anything changed since the last frame went. The
   * next look waits for the report to land, so there is never more than
   * one in flight - a slow one is not piled on top of - and a change seen
   * meanwhile goes the moment it has.
   */
  async function look() {
    timer = null;
    const t = now();
    const current = frame();
    const due = t - lastAt >= (watching ? SEND_WATCHED_MS : SEND_IDLE_MS);
    if (due || (watching && frameChanged(last, current, t - lastAt))) await send(current);
    if (!stopped) timer = setTimer(look, watching ? CHECK_MS : Math.max(0, SEND_IDLE_MS - (now() - lastAt)));
  }

  void look();
  return {
    stop() {
      stopped = true;
      if (timer !== null) clearTimer(timer);
    },
  };
}
