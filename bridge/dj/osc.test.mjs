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
    /** Empties a deck, as djay does to the one a mix has just freed. */
    empty(n) {
      time[n] = 0;
      send(`/djay/turntable${n}/song/duration`, 0);
      send(`/djay/turntable${n}/song/loaded`, 0);
      send(`/djay/turntable${n}/song/title`, "");
      send(`/djay/turntable${n}/song/artist`, "");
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
  assert.equal(r.decks.onAirDeck(r.now), 1);
  // The deck not on air is still the one a request goes onto.
  assert.equal(r.decks.idleDeck(r.now), 2);
});

test("an Automix mix: on air at the crossfader's halfway, and no deck is idle until it is over", () => {
  const r = rig();
  r.load(1, "Manchild", "Sabrina Carpenter", 213);
  r.play(1);
  r.send("/djay/mixer/crossfader", 0);
  r.advance(5000);
  assert.deepEqual(r.decks.onAir(r.now).onAir, { title: "Manchild", artist: "Sabrina Carpenter" });
  assert.equal(r.decks.onAir(r.now).deck, 1);

  r.load(2, "Creative", "Twi Shorts", 200);
  r.advance(4000);
  assert.equal(r.decks.idleDeck(r.now), 2);
  assert.equal(r.decks.skipWait(r.now), null, "a song is loaded to skip to");

  // The mix: deck 2 comes in and the crossfader travels across.
  r.play(2);
  r.advance(500);
  assert.equal(r.decks.mixing(r.now), true);
  assert.equal(r.decks.idleDeck(r.now), null, "loading onto the deck coming in would cut the song the room hears");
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
  assert.equal(r.decks.idleDeck(r.now), 1, "the freed deck is the idle one now");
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
  assert.equal(r.decks.idleDeck(later), null, "no deck is known to be idle without djay's word");
});

test("a pause keeps the idle deck, and before anything plays there is none", () => {
  const r = rig();
  r.load(1, "A", "X", 200);
  r.load(2, "B", "Y", 200);
  r.advance(4000);
  assert.equal(r.decks.idleDeck(r.now), null, "neither deck has been on air yet");
  r.play(2);
  r.advance(2000);
  r.play(2, false);
  r.advance(2000);
  assert.equal(r.decks.idleDeck(r.now), 1);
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

test("a mix settles for a moment after it ends, while Automix loads the freed deck", () => {
  const r = rig();
  r.load(1, "A", "X", 200);
  r.load(2, "B", "Y", 200);
  r.play(1);
  r.advance(4000);
  assert.equal(r.decks.mixSettling(r.now), false);
  r.play(2);
  r.advance(1000);
  assert.equal(r.decks.mixSettling(r.now), true);
  r.play(1, false);
  r.advance(1500);
  assert.equal(r.decks.mixing(r.now), false);
  assert.equal(r.decks.mixSettling(r.now), true, "Automix is still loading deck 1");
  r.advance(3000);
  assert.equal(r.decks.mixSettling(r.now), false);
});

test("nothing next: the freed deck stays empty because Automix switched itself off", () => {
  const r = rig();
  r.load(1, "Subha Hone Na De", "Mohit Chauhan", 300);
  r.load(2, "Run Away With Me", "Carly Rae Jepsen", 250);
  r.play(1);
  r.advance(4000);
  r.play(2);
  r.advance(2000);
  // As measured on 6.0.2: the deck that played out is emptied, and with
  // nothing left to play Automix switches off rather than loading anything.
  r.play(1, false);
  r.empty(1);
  r.advance(1000);
  assert.equal(r.decks.nothingNext(r.now), false, "Automix may still be loading it");
  assert.equal(r.decks.idleDeck(r.now), 1, "a request can fill the empty deck");
  assert.match(r.decks.skipWait(r.now), /nothing to skip to/, "skipping now hands djay nothing to move on to");
  r.advance(4500);
  assert.equal(r.decks.nothingNext(r.now), true);

  // Something lands on the deck: djay has a next song again.
  r.load(1, "Love Galore (feat. Travis Scott)", "SZA", 275);
  r.advance(100);
  assert.equal(r.decks.nothingNext(r.now), false);
  assert.equal(r.decks.skipWait(r.now), null, "the skip can go now");
});

test("nothing next is never guessed from a deck djay has not mentioned", () => {
  const r = rig();
  r.play(1);
  r.advance(10_000);
  assert.equal(r.decks.nothingNext(r.now), false);
  assert.equal(r.decks.skipWait(r.now), null, "an unmentioned deck does not hold a skip");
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
  assert.equal(d.segmentBar, null, "named half way through a bar: what the part is, not where it began");
  assert.equal(d.upcomingSegment, null);
  assert.equal(d.loudnessDb, -7.5, "the first reading is the average");
  assert.equal(frame.seenAt, r.now, "the positions are as of the last time djay sent them");
});

test("a part of the song begins where the part djay announced arrives on its downbeat, and only there", () => {
  const r = rig();
  const at = (bar, barPhase) => {
    r.send("/djay/turntable1/playback/bar", bar);
    r.send("/djay/turntable1/playback/barPhase", barPhase);
  };
  // As djay sends them: the part after next announced, then the part that has begun named.
  const parts = (type, upcoming) => {
    r.send("/djay/turntable1/playback/segment/upcomingType", ...(upcoming === undefined ? [] : [upcoming]));
    r.send("/djay/turntable1/playback/segment/type", ...(type === undefined ? [] : [type]));
  };
  const begins = () => r.decks.screen(r.now).decks[0].segmentBar;
  r.load(1, "Clarity", "Zedd", 270);
  r.play(1);
  r.advance(100);
  // The sequence measured on 6.0.2. Named half a beat into bar 6 as a mix finished: what, not where.
  at(6, 0.51);
  parts("Verse", "Pre-Chorus");
  assert.equal(begins(), null);
  // Cleared and named again 3.77 beats into the same bar after a tempo sync: still not where.
  at(6, 3.77);
  parts(undefined, undefined);
  assert.equal(r.decks.screen(r.now).decks[0].segment, null);
  parts("Verse", "Pre-Chorus");
  assert.equal(begins(), null);
  // Then each announced part, 0.002-0.04 beats after its downbeat.
  at(22, 0.03);
  parts("Pre-Chorus", "Chorus");
  assert.equal(begins(), 22);
  at(30, 0.002);
  parts("Chorus", "Drop");
  assert.equal(begins(), 30);
  // Named again mid-bar, even near a downbeat, the count stays.
  at(33, 3.9);
  parts(undefined, undefined);
  parts("Chorus", "Drop");
  assert.equal(begins(), 30);
  at(38, 0.04);
  parts("Drop", "Chorus");
  assert.equal(begins(), 38);
  // A part nobody announced, or one named late into its bar, keeps the count it had.
  at(41, 0.01);
  parts("Breakdown", "Outro");
  assert.equal(begins(), 38);
  at(46, 1.2);
  parts("Outro", undefined);
  assert.equal(begins(), 38);
  // A new song starts from nothing.
  r.load(1, "Titanium", "David Guetta", 245);
  assert.equal(begins(), null);
});

test("the screen's loudness is the meter averaged, not the latest reading", () => {
  const r = rig();
  r.load(1, "Clarity", "Zedd", 270);
  r.play(1);
  const loudness = () => r.decks.screen(r.now).decks[0].loudnessDb;
  // A steady -9 dB, as a beat's worth of readings swinging either side of it.
  for (let i = 0; i < 200; i++) {
    r.send("/djay/mixer/turntable1/meter", i % 2 ? -6.5 : -11.5);
    r.advance(20);
  }
  assert.ok(Math.abs(loudness() + 9) < 0.3, `loudness ${loudness()}`);
  // One loud reading barely moves it.
  r.send("/djay/mixer/turntable1/meter", -1);
  assert.ok(loudness() < -8.5, `loudness ${loudness()}`);
  // Silence pulls it down over about a second, and no further than the floor.
  for (let i = 0; i < 50; i++) {
    r.send("/djay/mixer/turntable1/meter", -300);
    r.advance(20);
  }
  assert.ok(loudness() < -40 && loudness() > -60, `after a second of silence ${loudness()}`);
  for (let i = 0; i < 500; i++) {
    r.send("/djay/mixer/turntable1/meter", -300);
    r.advance(20);
  }
  assert.ok(loudness() >= -60, `floored ${loudness()}`);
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
