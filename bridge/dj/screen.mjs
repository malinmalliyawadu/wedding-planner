/**
 * The lyrics screen's feed: djay's decks, sent to the app for a screen
 * on another device.
 *
 * The screen is the wedding app's `/wall/screen`, on whatever drives the
 * projector - not this laptop, because djay needs this laptop's focus
 * while Claude works it. So the decks go to the app and the screen reads
 * them back from there (the app's `dj-screen-relay.ts`): a `screen`
 * report to `/api/dj/bridge` four times a second while a screen is
 * watching, and every two seconds otherwise, so one that opens has
 * something at once and the app can say it is there.
 *
 * Synced lyrics need the song's position to a fraction of a second,
 * which a trip across the marquee's wifi and back cannot promise to
 * keep. So every frame says *when* it was true, in the app's clock: each
 * answer carries the app's time, the quickest recent round trip says how
 * far this Mac's clock is from it (`clockOffset`), and the screen does
 * the same sum on its side and runs the frame on from that moment. How
 * long the frame took to arrive then costs the words nothing.
 */

/** How often a frame goes while a screen is watching. The screen runs it on between. */
export const SEND_WATCHED_MS = 250;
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

/**
 * Sends `frame()` to the app through `post` until stopped. `post(body)`
 * resolves to the app's answer (`{ now, watching }`) or throws. Never
 * more than one report in flight: a slow one is not piled on top of.
 * `now` and `setTimer` are for the tests.
 */
export function relayScreen({ post, frame, log, now = Date.now, setTimer = setTimeout, clearTimer = clearTimeout }) {
  let samples = [];
  let watching = false;
  let failing = false;
  let stopped = false;
  let timer = null;

  async function send() {
    timer = null;
    const sentAt = now();
    const offset = clockOffset(samples);
    try {
      const answer = await post({
        type: "screen",
        at: offset === null ? null : sentAt + offset,
        frame: frame(),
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
    }
    if (!stopped) timer = setTimer(send, watching ? SEND_WATCHED_MS : SEND_IDLE_MS);
  }

  void send();
  return {
    stop() {
      stopped = true;
      if (timer !== null) clearTimer(timer);
    },
  };
}
