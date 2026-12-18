import assert from "node:assert/strict";
import { test } from "node:test";
import {
  CHECK_MS,
  SEEK_S,
  SEND_IDLE_MS,
  SEND_WATCHED_MS,
  clockOffset,
  clockSample,
  frameChanged,
  relayScreen,
  trueAt,
} from "./screen.mjs";

test("a round trip reads the app's clock from its middle", () => {
  assert.deepEqual(clockSample(1_000, 1_100, 5_050), { offsetMs: 4_000, rttMs: 100 });
});

test("the quickest trip is the one believed", () => {
  const samples = [clockSample(0, 400, 1_400), clockSample(1_000, 1_020, 2_010), clockSample(2_000, 2_300, 3_450)];
  assert.equal(clockOffset(samples), 1_000);
  assert.equal(clockOffset([]), null);
});

/** A relay driven by hand: a fake clock, timers run one at a time, and the app's answers scripted. */
function harness(answer, frame = () => ({ decks: null, song: { title: "Dancing Queen", artist: "ABBA" } })) {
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
    frame: () => frame(),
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
  // The slow interval counts from when the last report went, not from when it landed.
  const sentAt = 10_000 + SEND_IDLE_MS;
  assert.equal(h.sent[1].at, sentAt + 5_000);
  h.relay.stop();
});

test("frames go quickly only while a screen is watching", async () => {
  let watching = false;
  const h = harness((_, at) => ({ now: at, watching }));
  await h.settle();
  assert.equal(h.delays.at(-1), SEND_IDLE_MS - 40, "the slow interval, less the round trip");
  watching = true;
  await h.next();
  assert.equal(h.delays.at(-1), CHECK_MS, "looking for changes often");
  const before = h.sent.length;
  // Nothing changed, so nothing goes until the watched interval is up.
  for (let waited = 0; waited + CHECK_MS < SEND_WATCHED_MS - 40; waited += CHECK_MS) await h.next();
  assert.equal(h.sent.length, before);
  for (let waited = 0; waited < 2 * CHECK_MS + 40; waited += CHECK_MS) await h.next();
  assert.equal(h.sent.length, before + 1);
  h.relay.stop();
});

test("an app that cannot be reached is tried again at the slow rate", async () => {
  const h = harness(() => {
    throw new Error("offline");
  });
  await h.settle();
  assert.equal(h.delays.at(-1), SEND_IDLE_MS - 40, "the slow interval, less the round trip");
  h.relay.stop();
});

test("a change goes at once while a screen is watching", async () => {
  let song = { title: "Dancing Queen", artist: "ABBA" };
  const h = harness((_, at) => ({ now: at, watching: true }), () => ({ decks: null, song }));
  await h.settle();
  await h.next();
  const before = h.sent.length;
  song = { title: "Waterloo", artist: "ABBA" };
  await h.next();
  assert.equal(h.sent.length, before + 1);
  assert.equal(h.sent.at(-1).frame.song.title, "Waterloo");
  h.relay.stop();
});

const deck = (over = {}) => ({
  deck: 1,
  title: "Dancing Queen",
  artist: "ABBA",
  album: null,
  durationS: 230,
  timeS: 60,
  rate: 1,
  bpm: 101,
  barPhase: 0,
  bar: 10,
  meterDb: -8,
  playing: true,
  segment: null,
  upcomingSegment: null,
  ...over,
});
const frameOf = (...decks) => ({ decks: { onAir: 1, mixing: false, decks }, song: null });

test("a deck playing on as it was is not a change", () => {
  const before = frameOf(deck());
  // Half a second later, at a slightly different level: what the screen would have worked out.
  assert.equal(frameChanged(before, frameOf(deck({ timeS: 60.5, meterDb: -6, barPhase: 0.8 })), 500), false);
  // Synced to a faster tempo, the song's own seconds go by faster.
  const quick = frameOf(deck({ rate: 1.1 }));
  assert.equal(frameChanged(quick, frameOf(deck({ rate: 1.1, timeS: 61.1 })), 1000), false);
  // A stopped deck stays where it is.
  const held = frameOf(deck({ playing: false }));
  assert.equal(frameChanged(held, frameOf(deck({ playing: false })), 1000), false);
});

test("a seek, a stop, a new song, a new tempo and a handover are changes", () => {
  const before = frameOf(deck());
  assert.equal(frameChanged(null, before, 0), true);
  assert.equal(frameChanged(before, frameOf(deck({ timeS: 60 + 0.1 + SEEK_S + 0.01 })), 100), true, "a seek");
  assert.equal(frameChanged(before, frameOf(deck({ timeS: 60 })), 400), true, "stuck while said to play");
  assert.equal(frameChanged(before, frameOf(deck({ playing: false })), 0), true, "a stop");
  assert.equal(frameChanged(before, frameOf(deck({ title: "Waterloo", timeS: 0 })), 0), true, "a new song");
  assert.equal(frameChanged(before, frameOf(deck({ rate: 1.02 })), 0), true, "a new tempo");
  assert.equal(frameChanged(before, frameOf(deck({ segment: "chorus" })), 0), true, "a new part");
  const chorus = frameOf(deck({ segment: "Chorus", segmentBar: 30 }));
  assert.equal(frameChanged(chorus, frameOf(deck({ segment: "Chorus", segmentBar: 38 })), 0), true, "a part named like the last");
  const two = frameOf(deck(), deck({ deck: 2, title: "Waterloo", timeS: 10 }));
  assert.equal(frameChanged(two, { ...two, decks: { ...two.decks, onAir: 2 } }, 0), true, "a handover");
  assert.equal(frameChanged(before, { decks: null, song: null }, 0), true, "djay gone quiet");
});

test("a frame is stamped with when djay said where the decks were, not when it went", () => {
  const frame = (seenAt) => ({ decks: { onAir: 1, mixing: false, seenAt, decks: [] }, song: null });
  assert.equal(trueAt(frame(9_985), 10_000), 9_985);
  // No reading yet, an older bridge, or a reading that claims to be from the future: when it went.
  assert.equal(trueAt(frame(null), 10_000), 10_000);
  assert.equal(trueAt({ decks: null, song: null }, 10_000), 10_000);
  assert.equal(trueAt(frame(10_005), 10_000), 10_000);
});
