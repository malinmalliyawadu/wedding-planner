import assert from "node:assert/strict";
import { test } from "node:test";
import { createDecks, parseOsc, unescapeOsc } from "./osc.mjs";

/** One OSC message, built the way djay sends it. */
function message(address, ...args) {
  const str = (s) => {
    const raw = Buffer.from(`${s}\0`, "utf8");
    return Buffer.concat([raw, Buffer.alloc((4 - (raw.length % 4)) % 4)]);
  };
  const tags = "," + args.map((a) => (typeof a === "string" ? "s" : "f")).join("");
  const parts = [str(address), str(tags)];
  for (const a of args) {
    if (typeof a === "string") parts.push(str(a));
    else {
      const b = Buffer.alloc(4);
      b.writeFloatBE(a);
      parts.push(b);
    }
  }
  return Buffer.concat(parts);
}

test("parseOsc reads djay's messages and bundles", () => {
  const [title] = parseOsc(message("/djay/turntable2/song/title", "Kōwhai (Live)"));
  assert.deepEqual(title, { address: "/djay/turntable2/song/title", args: ["Kōwhai (Live)"] });

  const [fader] = parseOsc(message("/djay/mixer/crossfader", 0.25));
  assert.equal(fader.address, "/djay/mixer/crossfader");
  assert.equal(fader.args[0], 0.25);

  const inner = [message("/djay/turntable1/playback/time", 12.5), message("/djay/mixer/crossfader", 1)];
  const bundle = Buffer.concat([
    Buffer.from("#bundle\0", "utf8"),
    Buffer.alloc(8),
    ...inner.flatMap((m) => {
      const size = Buffer.alloc(4);
      size.writeInt32BE(m.length);
      return [size, m];
    }),
  ]);
  assert.deepEqual(
    parseOsc(bundle).map((m) => m.address),
    ["/djay/turntable1/playback/time", "/djay/mixer/crossfader"],
  );
  assert.throws(() => parseOsc(Buffer.from("hello world\0")));
});

test("unescapeOsc reads djay's octal escapes back into text", () => {
  // As djay 6.0.2 sent it: one Latin-1 byte.
  assert.equal(unescapeOsc("DJ \\326tzi"), "DJ Ötzi");
  assert.equal(unescapeOsc("Se\\361orita"), "Señorita");
  // UTF-8 bytes, should a version escape those instead.
  assert.equal(unescapeOsc("K\\305\\215whai"), "Kōwhai");
  assert.equal(unescapeOsc("AC\\\\DC"), "AC\\DC");
  assert.equal(unescapeOsc("Plain"), "Plain");
});

test("titles and artists are unescaped as they arrive", () => {
  const decks = createDecks();
  decks.handle("/djay/turntable1/song/title", ["Hey Baby (Uhh Ahh) [Radio Mix]"], 0);
  decks.handle("/djay/turntable1/song/artist", ["DJ \\326tzi"], 0);
  decks.handle("/djay/turntable1/song/loaded", [1], 0);
  assert.deepEqual(decks.loadsSince(0)[0].artist, "DJ Ötzi");
});

/**
 * A pretend djay driving `createDecks` the way 6.0.2 was measured doing
 * it: deck times every 20ms, song details only when a deck loads.
 */
function rig() {
  const decks = createDecks();
  let now = 1_000_000;
  const time = { 1: 0, 2: 0 };
  const rolling = { 1: false, 2: false };
  const send = (address, ...args) => decks.handle(address, args, now);
  return {
    decks,
    get now() {
      return now;
    },
    send,
    play(n, on = true) {
      rolling[n] = on;
      if (!on) send(`/djay/turntable${n}/playback/playing`, 0);
    },
    load(n, title, artist, durationS) {
      time[n] = 0;
      send(`/djay/turntable${n}/song/loaded`, 0);
      send(`/djay/turntable${n}/song/title`, title);
      send(`/djay/turntable${n}/song/artist`, artist);
      send(`/djay/turntable${n}/song/duration`, durationS);
      send(`/djay/turntable${n}/song/loaded`, 1);
    },
    /** Moves the clock on, streaming deck times as djay does. */
    advance(ms) {
      for (let t = 0; t < ms; t += 20) {
        now += 20;
        for (const n of [1, 2]) {
          if (rolling[n]) time[n] += 0.02;
          send(`/djay/turntable${n}/playback/time`, time[n]);
        }
      }
    },
  };
}

test("a deck already playing when the bridge starts has no title to give", () => {
  const r = rig();
  r.play(1);
  r.advance(2000);
  assert.equal(r.decks.live(r.now), true);
  assert.equal(r.decks.onAir(r.now), undefined);
  // But which deck is idle is known from the times alone.
  assert.deepEqual(r.decks.cueTarget(r.now), { deck: 2 });
  assert.equal(r.decks.onAirDeck(r.now), 1);
});

test("an Automix mix: on air at the crossfader's halfway, idle once the deck has settled", () => {
  const r = rig();
  r.load(1, "Manchild", "Sabrina Carpenter", 213);
  r.play(1);
  r.send("/djay/mixer/crossfader", 0);
  r.advance(5000);
  assert.deepEqual(r.decks.onAir(r.now).onAir, { title: "Manchild", artist: "Sabrina Carpenter" });
  assert.equal(r.decks.onAir(r.now).deck, 1);

  r.load(2, "Creative", "Twi Shorts", 200);
  r.advance(4000);
  assert.deepEqual(r.decks.cueTarget(r.now), { deck: 2 });

  // The mix: deck 2 comes in and the crossfader travels across.
  r.play(2);
  r.advance(500);
  assert.equal(r.decks.mixing(r.now), true);
  assert.deepEqual(r.decks.cueTarget(r.now), { wait: "a mix is under way" });
  r.send("/djay/mixer/crossfader", 0.4);
  r.advance(100);
  assert.equal(r.decks.onAir(r.now).onAir.title, "Manchild");
  r.send("/djay/mixer/crossfader", 0.6);
  r.advance(100);
  assert.equal(r.decks.onAir(r.now).onAir.title, "Creative");

  // Deck 1 stops, and Automix loads its next pick onto it at once.
  r.send("/djay/mixer/crossfader", 1);
  r.play(1, false);
  r.load(1, "Love Galore (feat. Travis Scott)", "SZA", 275);
  r.advance(1000);
  assert.equal(r.decks.mixing(r.now), false);
  assert.deepEqual(r.decks.cueTarget(r.now), { wait: "deck 1 has only just come free" }, "Automix may still be loading it");
  r.advance(3000);
  assert.deepEqual(r.decks.cueTarget(r.now), { deck: 1 });
  assert.equal(r.decks.onAir(r.now).onAir.title, "Creative");
});

test("time left allows for the tempo the deck is synced to", () => {
  const r = rig();
  r.load(1, "Love Galore", "SZA", 120);
  r.send("/djay/turntable1/song/bpm", 135);
  r.send("/djay/turntable1/playback/bpm", 121.5); // 0.9 of its own tempo
  r.play(1);
  r.advance(2000);
  const { remainingMs } = r.decks.onAir(r.now);
  // About 118 song-seconds left, at 0.9 speed.
  assert.ok(Math.abs(remainingMs - (118 / 0.9) * 1000) < 100, `remainingMs ${remainingMs}`);
});

test("a pause keeps the song on air, and silence from djay forgets it", () => {
  const r = rig();
  r.load(2, "Creative", "Twi Shorts", 200);
  r.play(2);
  r.advance(2000);
  r.play(2, false);
  r.advance(2000);
  assert.equal(r.decks.onAir(r.now).onAir.title, "Creative");

  // djay stops sending: nothing is known any more.
  const later = r.now + 5000;
  assert.equal(r.decks.live(later), false);
  assert.equal(r.decks.onAir(later), undefined);
  assert.deepEqual(r.decks.cueTarget(later), { deck: null });
});

test("with nothing playing, the driver chooses the deck", () => {
  const r = rig();
  r.load(1, "A", "X", 200);
  r.load(2, "B", "Y", 200);
  r.advance(4000);
  assert.deepEqual(r.decks.cueTarget(r.now), { deck: null });
});

test("loading a track or jumping to a cue point is not play", () => {
  const r = rig();
  r.load(1, "A", "X", 200);
  r.load(2, "B", "Y", 200);
  r.play(1);
  r.advance(4000);
  // Deck 2 is cued forward to its first cue point, a leap in its time.
  r.send("/djay/turntable2/playback/time", 30);
  r.advance(20);
  assert.equal(r.decks.mixing(r.now), false);
  assert.equal(r.decks.onAir(r.now).onAir.title, "A");
});

test("loadsSince lists what landed, on which deck", () => {
  const r = rig();
  r.play(1);
  r.advance(1000);
  const since = r.now;
  r.load(2, "Dancing Queen", "ABBA", 230);
  r.advance(100);
  assert.deepEqual(
    r.decks.loadsSince(since).map(({ deck, title, artist }) => ({ deck, title, artist })),
    [{ deck: 2, title: "Dancing Queen", artist: "ABBA" }],
  );
  assert.deepEqual(r.decks.loadsSince(r.now + 1), []);
});

test("the screen's frame: each deck's place in the song and the bar, and its level", () => {
  const r = rig();
  r.load(2, "Dancing Queen", "ABBA", 230);
  r.send("/djay/turntable2/song/album", "Arrival");
  r.send("/djay/turntable2/song/bpm", 100);
  r.send("/djay/turntable2/playback/bpm", 101);
  r.play(2);
  r.advance(2000);
  // As measured on 6.0.2: the meter in dBFS, -300 for a silent deck.
  r.send("/djay/mixer/turntable2/meter", -7.5);
  r.send("/djay/mixer/turntable1/meter", -300);
  r.send("/djay/turntable2/playback/barPhase", 2.25);
  r.send("/djay/turntable2/playback/bar", 11);
  r.send("/djay/turntable2/playback/segment/type", "Chorus");

  let frame = r.decks.screen(r.now);
  assert.equal(frame.crossfader, null, "until djay has said where it is");
  r.send("/djay/mixer/crossfader", 1);
  frame = r.decks.screen(r.now);
  assert.equal(frame.onAir, 2);
  assert.equal(frame.mixing, false);
  assert.equal(frame.crossfader, 1);
  // Deck 1 has neither a song nor play, so it is left out.
  assert.deepEqual(
    frame.decks.map((d) => d.deck),
    [2],
  );
  const [d] = frame.decks;
  assert.equal(d.title, "Dancing Queen");
  assert.equal(d.album, "Arrival");
  assert.equal(d.durationS, 230);
  assert.ok(Math.abs(d.timeS - 2) < 0.05, `timeS ${d.timeS}`);
  assert.equal(d.rate, 1.01);
  assert.equal(d.bpm, 101);
  assert.equal(d.barPhase, 2.25);
  assert.equal(d.bar, 11);
  assert.equal(d.meterDb, -7.5);
  assert.equal(d.playing, true);
  assert.equal(d.segment, "Chorus");
  assert.equal(d.upcomingSegment, null);
});

test("the screen's frame is null while djay is not sending, and names an untitled deck that plays", () => {
  const r = rig();
  assert.equal(r.decks.screen(r.now), null);
  r.play(1);
  r.advance(1000);
  const frame = r.decks.screen(r.now);
  assert.equal(frame.onAir, 1);
  assert.equal(frame.decks[0].title, null, "only a load says what the song is");
  assert.equal(frame.decks[0].playing, true);
});
