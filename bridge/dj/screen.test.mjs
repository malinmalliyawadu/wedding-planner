import assert from "node:assert/strict";
import { test } from "node:test";
import { SEND_IDLE_MS, SEND_WATCHED_MS, clockOffset, clockSample, relayScreen } from "./screen.mjs";

test("a round trip reads the app's clock from its middle", () => {
  assert.deepEqual(clockSample(1_000, 1_100, 5_050), { offsetMs: 4_000, rttMs: 100 });
});

test("the quickest trip is the one believed", () => {
  const samples = [clockSample(0, 400, 1_400), clockSample(1_000, 1_020, 2_010), clockSample(2_000, 2_300, 3_450)];
  assert.equal(clockOffset(samples), 1_000);
  assert.equal(clockOffset([]), null);
});

/** A relay driven by hand: a fake clock, timers run one at a time, and the app's answers scripted. */
function harness(answer) {
  let clock = 10_000;
  const sent = [];
  const delays = [];
  let pending = null;
  const relay = relayScreen({
    post: async (body) => {
      sent.push(body);
      clock += 40; // the round trip
      return answer(body, clock - 20);
    },
    frame: () => ({ decks: null, song: { title: "Dancing Queen", artist: "ABBA" } }),
    log: () => {},
    now: () => clock,
    setTimer: (fn, ms) => {
      delays.push(ms);
      pending = fn;
      return 1;
    },
    clearTimer: () => {
      pending = null;
    },
  });
  const settle = () => new Promise((resolve) => setImmediate(resolve));
  return {
    sent,
    delays,
    relay,
    settle,
    async next() {
      const fn = pending;
      pending = null;
      clock += delays.at(-1);
      fn();
      await settle();
    },
  };
}

test("frames are stamped in the app's clock once it has been measured", async () => {
  // The app's clock runs 5 seconds ahead of this Mac's.
  const h = harness((_, appSaidAt) => ({ now: appSaidAt + 5_000, watching: false }));
  await h.settle();
  assert.equal(h.sent[0].type, "screen");
  assert.equal(h.sent[0].at, null, "nothing measured yet, so no stamp");
  assert.deepEqual(h.sent[0].frame.song, { title: "Dancing Queen", artist: "ABBA" });
  await h.next();
  const sentAt = 10_000 + 40 + SEND_IDLE_MS;
  assert.equal(h.sent[1].at, sentAt + 5_000);
  h.relay.stop();
});

test("frames go quickly only while a screen is watching", async () => {
  let watching = false;
  const h = harness((_, at) => ({ now: at, watching }));
  await h.settle();
  assert.equal(h.delays.at(-1), SEND_IDLE_MS);
  watching = true;
  await h.next();
  assert.equal(h.delays.at(-1), SEND_WATCHED_MS);
  h.relay.stop();
});

test("an app that cannot be reached is tried again at the slow rate", async () => {
  const h = harness(() => {
    throw new Error("offline");
  });
  await h.settle();
  assert.equal(h.delays.at(-1), SEND_IDLE_MS);
  h.relay.stop();
});
