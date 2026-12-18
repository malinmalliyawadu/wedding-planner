import dgram from "node:dgram";

/**
 * djay's own account of its decks, over OSC.
 *
 * djay Pro 6 can send what its decks are doing to another program
 * (Settings > Advanced > OSC; it sends to 127.0.0.1:10000 unless told
 * otherwise). That is the first thing djay has ever offered a program
 * like this one, and it answers three questions the bridge used to have
 * to guess at or pay Claude to look at:
 *
 *   - what is on air, and how long it has left
 *   - which deck is idle, so a request goes onto the right one, and
 *     not in the middle of a mix
 *   - whether a request actually landed on a deck
 *
 * Two kinds of message come in, and the difference shapes everything
 * here. Each deck's playback time and level stream about fifty times a
 * second, all the time. The song's title, artist, duration and
 * "loaded" flag are sent only when they change - when a deck loads a
 * track. So a deck playing when the bridge started has no title until it
 * loads its next one, and until then this says it does not know, and
 * the bridge leans on Now Playing as before.
 *
 * Timings measured on djay 6.0.2 with Automix: a mix runs the crossfader
 * from one end to the other over about twenty seconds (0 is deck 1, 1 is
 * deck 2); the outgoing deck then stops, and Automix loads its next
 * track onto it straight away, the title arriving at once and `loaded`
 * about a second and a half later.
 */

/** A deck is playing if its time moved this recently. */
const PLAYING_WINDOW_MS = 1000;
/**
 * The most a deck's time can move between two messages and still be
 * play. Messages come about fifty times a second; this allows for a
 * busy moment on the Mac without counting a jump to a cue point.
 */
const MAX_STEP_S = 0.5;
/**
 * How long the screen's loudness takes to follow the meter: the time to
 * close all but 1/e of the gap, so it reads roughly the last bar or two.
 * djay's meter is not a beat signal - measured on 6.0.2 it swings about
 * 5 dB inside every beat, at no steady point in it - and the screen hears
 * it only a few times a second, so a raw reading is a dice roll each
 * time. Averaged, it says how hard the music is going, which is what the
 * screen wants it for; the beat comes from the grid.
 */
export const LOUDNESS_TAU_MS = 1000;
/** The quietest a meter reading counts as, so a silent deck's -300 does not swamp the average. */
const LOUDNESS_FLOOR_DB = -60;
/**
 * How soon after a downbeat a new part of the song must be named for that
 * downbeat to be where it began. Measured on 6.0.2, a part that begins
 * while the deck plays is named 0.002-0.04 beats after its downbeat, and
 * is always the part djay had announced as coming next (`upcomingType`,
 * sent just before it). djay also names the part at other moments - half
 * a beat into a bar as a mix finishes, or cleared and named again 3.77
 * beats into one after a tempo sync - and those say what the part is,
 * not where it began.
 */
const SEGMENT_AFTER_DOWNBEAT_BEATS = 0.15;
/** djay has gone quiet (OSC turned off, or djay quit) after this long without a packet. */
const LIVE_WINDOW_MS = 3000;
/**
 * How long after a mix djay is still settling: Automix loads the
 * playlist's next song onto the deck the mix freed, and the app may not
 * yet have heard which song came in. A skip and a load both wait it out
 * (`mixSettling`): a load landing as Automix fills the deck would race it.
 */
const SETTLE_MS = 3000;
/** The two decks Automix mixes between. */
const LOADABLE = [1, 2];
/**
 * How long the deck that is not on air may sit empty while the other plays
 * before djay is taken to have nothing to play next. Automix fills the
 * deck a mix frees from its playlist within half a second; when it has
 * switched itself off instead (the playlist ran out, or someone stopped
 * it), the deck stays empty.
 */
const NOTHING_NEXT_MS = 5000;

// ---------------------------------------------------------------------------
// The wire format.

const pad4 = (n) => (n + 3) & ~3;

function readString(buf, at) {
  let end = at;
  while (end < buf.length && buf[end] !== 0) end += 1;
  if (end >= buf.length) throw new Error("unterminated string");
  return [buf.toString("utf8", at, end), pad4(end + 1)];
}

/**
 * The messages in one OSC packet, bundles flattened: `{ address, args }`.
 * Throws on a packet that is not OSC. Only the argument types djay sends,
 * and the common ones beside them, are read; an unknown type ends the
 * message rather than misreading what follows.
 */
export function parseOsc(buf, at = 0, end = buf.length, out = []) {
  const [head, afterHead] = readString(buf, at);
  if (head === "#bundle") {
    let p = afterHead + 8; // the time tag
    while (p < end) {
      const size = buf.readInt32BE(p);
      parseOsc(buf, p + 4, p + 4 + size, out);
      p += 4 + size;
    }
    return out;
  }
  if (!head.startsWith("/")) throw new Error("not an OSC message");
  let p = afterHead;
  let tags = ",";
  if (p < end && buf[p] === 0x2c) [tags, p] = readString(buf, p);
  const args = [];
  for (const tag of tags.slice(1)) {
    if (tag === "i") {
      args.push(buf.readInt32BE(p));
      p += 4;
    } else if (tag === "f") {
      args.push(buf.readFloatBE(p));
      p += 4;
    } else if (tag === "d") {
      args.push(buf.readDoubleBE(p));
      p += 8;
    } else if (tag === "h") {
      args.push(Number(buf.readBigInt64BE(p)));
      p += 8;
    } else if (tag === "s" || tag === "S") {
      let text;
      [text, p] = readString(buf, p);
      args.push(text);
    } else if (tag === "T") args.push(true);
    else if (tag === "F") args.push(false);
    else if (tag === "N") args.push(null);
    else break;
  }
  out.push({ address: head, args });
  return out;
}

// ---------------------------------------------------------------------------
// The decks.

function emptyDeck(number) {
  return {
    number,
    /** Undefined until djay says, which it only does when the deck loads. */
    title: undefined,
    artist: undefined,
    album: undefined,
    durationS: undefined,
    songBpm: undefined,
    playbackBpm: undefined,
    loaded: undefined,
    timeS: undefined,
    /**
     * Where the deck is in the bar, in beats: 0 at the downbeat, rising
     * to just under 4. djay's beat grid, so it is on the music's own
     * downbeat rather than wherever the song's first sample happens to
     * fall. For the lyrics screen's visuals; nothing else reads it.
     */
    barPhase: undefined,
    /** Bars since the start of the song, by the same grid. */
    bar: undefined,
    /** The deck's output level in dBFS: about -5 loud, -300 silent. */
    meterDb: undefined,
    /** The meter averaged over `LOUDNESS_TAU_MS`, in dBFS, floored at `LOUDNESS_FLOOR_DB`. */
    loudnessDb: undefined,
    /** When the meter was last read, for the average's step. */
    meterAt: 0,
    /** djay's name for the part of the song playing ("Drop"), and the next; sent only when it changes. */
    segment: undefined,
    upcomingSegment: undefined,
    /**
     * The bar the part of the song playing began on, known only from the
     * announced part arriving on its downbeat (`SEGMENT_AFTER_DOWNBEAT_BEATS`):
     * about 17ms after it, in a packet of its own, by which time `bar` has
     * already ticked over. Kept through every other naming. The screen
     * holds a new section back until this bar comes round on it, so a
     * sound delay moves the section with the beat. In the song measured
     * the parts began on bars 22, 30 and 38, which eight does not divide.
     */
    segmentBar: undefined,
    /**
     * The part djay last announced as coming next, kept through the empty
     * message it sends before announcing it again - and so still known
     * when the part itself arrives, just after the next announcement.
     */
    announcedSegment: undefined,
    /** When the playback time last moved. */
    movedAt: 0,
    /** When it last finished loading a track. */
    loadedAt: 0,
    /** Every finished load: { title, artist, at }. */
    loads: [],
  };
}

/**
 * A string as djay means it. djay 6.0.2 sends anything outside ASCII as
 * a backslash and three octal digits - "DJ Ötzi" arrives as "DJ \326tzi",
 * one Latin-1 byte - so a run of escapes is read back as UTF-8 where the
 * bytes make UTF-8 (in case another version escapes that way), and as
 * Latin-1 where they do not.
 */
export function unescapeOsc(value) {
  if (!value.includes("\\")) return value;
  return value.replace(/(?:\\[0-7]{3})+|\\\\/g, (run) => {
    if (run === "\\\\") return "\\";
    const bytes = Buffer.from(run.split("\\").slice(1).map((octal) => parseInt(octal, 8)));
    const utf8 = bytes.toString("utf8");
    return utf8.includes("\uFFFD") ? bytes.toString("latin1") : utf8;
  });
}

const text = (value) =>
  typeof value === "string" && value.trim() !== "" ? unescapeOsc(value.trim()) : null;

/**
 * A segment as djay names it. djay 6.0.2 sends the words on its waveform
 * strip - "Verse", "Pre-Chorus", "Buildup", "Drop", "Breakdown" - on the
 * bar line where the section changes, as empty arguments when a deck
 * unloads, and again at other moments (see `SEGMENT_AFTER_DOWNBEAT_BEATS`).
 * The app reads them (`src/lib/dj-sections.ts`); a number is still passed
 * through as it came, in case another version sends djay's internal type
 * instead, and the screen then treats it as a section it has no name for.
 */
const segmentName = (value) => (typeof value === "number" ? value : (text(value) ?? undefined));

/**
 * What djay's decks are doing, kept from its OSC messages. Pure: the
 * clock is passed in, so the tests can drive it.
 */
export function createDecks() {
  const decks = new Map();
  let crossfader;
  let heardAt = -Infinity;
  /** When djay last said where its decks are: what the screen's positions are as of. */
  let positionsAt = -Infinity;
  /** The deck last judged on air, which keeps it through a pause. */
  let onAirNumber = null;
  /** When two loadable decks were last both playing: the tail of the latest mix. */
  let mixSeenAt = -Infinity;

  const deck = (number) => {
    if (!decks.has(number)) decks.set(number, emptyDeck(number));
    return decks.get(number);
  };

  function playing(d, now) {
    return d.movedAt > 0 && now - d.movedAt <= PLAYING_WINDOW_MS;
  }

  /**
   * How fast the deck's song is going by, against its own clock. djay
   * keeps time in the song's own seconds; synced to another tempo, a song
   * plays faster or slower than that.
   */
  function rateOf(d) {
    return d.songBpm && d.playbackBpm ? d.playbackBpm / d.songBpm : 1;
  }

  function handle(address, args, now) {
    heardAt = now;
    const value = args[0];
    if (address === "/djay/mixer/crossfader") {
      if (typeof value === "number") crossfader = value;
      judgeOnAir(now);
      return;
    }
    const meter = /^\/djay\/mixer\/turntable(\d+)\/meter$/.exec(address);
    if (meter) {
      if (typeof value !== "number") return;
      const d = deck(Number(meter[1]));
      const db = Math.max(LOUDNESS_FLOOR_DB, value);
      d.loudnessDb =
        d.loudnessDb === undefined
          ? db
          : db + (d.loudnessDb - db) * Math.exp(-Math.max(0, now - d.meterAt) / LOUDNESS_TAU_MS);
      d.meterAt = now;
      d.meterDb = value;
      return;
    }
    const match = /^\/djay\/turntable(\d+)\/(song|playback)\/([\w/]+)$/.exec(address);
    if (!match) return;
    const d = deck(Number(match[1]));
    const field = `${match[2]}/${match[3]}`;
    switch (field) {
      case "song/title":
        d.title = text(value);
        // A new song: nothing about the last one's parts carries over.
        d.segmentBar = undefined;
        d.announcedSegment = undefined;
        break;
      case "song/artist":
        d.artist = text(value);
        break;
      case "song/album":
        d.album = text(value);
        break;
      case "playback/barPhase":
        if (typeof value === "number") d.barPhase = value;
        break;
      case "playback/bar":
        if (typeof value === "number") d.bar = value;
        break;
      case "playback/segment/type":
        d.segment = segmentName(value);
        if (
          d.segment !== undefined &&
          d.segment === d.announcedSegment &&
          d.bar !== undefined &&
          (d.barPhase ?? 0) < SEGMENT_AFTER_DOWNBEAT_BEATS
        ) {
          d.segmentBar = d.bar;
        }
        break;
      case "playback/segment/upcomingType": {
        const next = segmentName(value);
        // djay announces the part after next just before naming the one
        // that has begun, so the announcement it replaces is the one to
        // hold the new part against.
        if (d.upcomingSegment !== undefined && next !== d.upcomingSegment) d.announcedSegment = d.upcomingSegment;
        d.upcomingSegment = next;
        break;
      }
      case "song/duration":
        d.durationS = typeof value === "number" && value > 0 ? value : undefined;
        break;
      case "song/bpm":
        d.songBpm = typeof value === "number" && value > 0 ? value : undefined;
        break;
      case "playback/bpm":
        d.playbackBpm = typeof value === "number" && value > 0 ? value : undefined;
        break;
      case "song/loaded": {
        const loaded = value === 1 || value === true;
        if (loaded && d.loaded !== true) {
          d.loadedAt = now;
          if (d.title) d.loads.push({ title: d.title, artist: d.artist ?? null, at: now });
          if (d.loads.length > 20) d.loads.shift();
        }
        // Emptying a deck for the next track clears what was on it; the
        // new title follows straight after.
        if (!loaded && d.loaded === true) d.loadedAt = now;
        d.loaded = loaded;
        break;
      }
      case "playback/time":
        if (typeof value !== "number") break;
        // Playing is time creeping forward. Loading a track sends it back
        // to the start, and a jump to a cue point leaps; neither is play.
        if (d.timeS !== undefined && value > d.timeS && value - d.timeS < MAX_STEP_S) d.movedAt = now;
        d.timeS = value;
        positionsAt = now;
        break;
      case "playback/playing":
        if (value === 0 || value === false) {
          // Said outright, so believed at once rather than a second later.
          d.movedAt = 0;
        }
        break;
      default:
        break;
    }
    // Kept up to date as messages arrive rather than when asked, so a
    // pause straight after a song started still knows which song it was.
    judgeOnAir(now);
  }

  /** Which deck is on air: a number, or null when nothing has played yet. */
  function judgeOnAir(now) {
    const going = [...decks.values()].filter((d) => playing(d, now));
    if (going.filter((d) => LOADABLE.includes(d.number)).length > 1) mixSeenAt = now;
    if (going.length === 1) onAirNumber = going[0].number;
    else if (going.length > 1) {
      const numbers = going.map((d) => d.number);
      if (numbers.includes(1) && numbers.includes(2) && crossfader !== undefined) {
        // A mix from one to the other: the song coming in is on air once
        // the crossfader is past halfway towards it.
        onAirNumber = crossfader < 0.5 ? 1 : 2;
      } else if (!numbers.includes(onAirNumber)) {
        onAirNumber = numbers[0];
      }
    }
    // Nothing playing is a pause, not silence: what was on air stays on.
    return onAirNumber;
  }

  return {
    handle,

    /** Whether djay is sending at all. */
    live(now) {
      return now - heardAt <= LIVE_WINDOW_MS;
    },

    /**
     * What is on air, as `{ onAir, remainingMs }`, or undefined when that
     * cannot be told: djay is not sending, nothing has played, or the deck
     * on air has not said what it is.
     */
    onAir(now) {
      if (!this.live(now)) return undefined;
      const number = judgeOnAir(now);
      if (number === null) return undefined;
      const d = deck(number);
      if (!d.title) return undefined;
      let remainingMs;
      if (d.durationS !== undefined && d.timeS !== undefined) {
        remainingMs = Math.max(0, ((d.durationS - d.timeS) / rateOf(d)) * 1000);
      }
      return { onAir: { title: d.title, artist: d.artist ?? null }, remainingMs, deck: number };
    },

    /** Two decks playing at once: a mix is under way. */
    mixing(now) {
      return this.live(now) && LOADABLE.filter((n) => playing(deck(n), now)).length > 1;
    },

    /**
     * Whether a mix is under way or ended less than `SETTLE_MS` ago, when
     * Automix is still loading the next song onto the deck it freed and
     * the app may not yet have heard which song came in.
     */
    mixSettling(now) {
      return this.mixing(now) || now - mixSeenAt < SETTLE_MS;
    },

    /**
     * Whether djay has nothing to play next: one deck playing, and the
     * other said outright to be empty for `NOTHING_NEXT_MS`. Automix has
     * switched itself off, and the song on air will be followed by
     * silence. An empty deck djay has not mentioned since the bridge
     * started is not taken as empty.
     */
    nothingNext(now) {
      const other = this.idleEmpty(now);
      return other !== null && now - other.loadedAt >= NOTHING_NEXT_MS;
    },

    /**
     * The deck that is not on air, when one deck is playing and djay has
     * said outright that the other is empty; otherwise null. Nothing is
     * loaded to follow the song on air: Automix is either filling the deck
     * a mix freed or has switched itself off. Moving on
     * now would hand djay nothing to move on to, and djay then picks a
     * song of its own. A deck djay has not mentioned since the bridge
     * started is not taken as empty.
     */
    idleEmpty(now) {
      if (!this.live(now)) return null;
      const going = LOADABLE.filter((n) => playing(deck(n), now));
      if (going.length !== 1) return null;
      const other = deck(LOADABLE.find((n) => n !== going[0]));
      return other.loaded === false ? other : null;
    },

    /**
     * Why the song on air should not be skipped yet, or null when it can
     * be: djay has nothing loaded to follow it (`idleEmpty`). Automix
     * filling the deck - or the bridge starting it again - or a request
     * being loaded fills it, and the skip goes then.
     */
    skipWait(now) {
      const other = this.idleEmpty(now);
      return other === null ? null : `deck ${other.number} is empty, so there is nothing to skip to yet`;
    },

    /**
     * Everything the lyrics screen draws from, as one frame (screen.mjs
     * streams it to the page): which deck is on air, and for every deck
     * that has a song or is playing one, where it is in the song and the
     * bar and how loud it is. Positions are as of the newest message;
     * the page runs them on from there by `rate` and `bpm` until the next
     * frame, so it can draw at its own frame rate. Null while djay is
     * not sending.
     *
     * The crossfader goes too (0 is deck 1, 1 is deck 2; null until djay
     * has sent it), so the screen can hand from one song to the next as
     * the room hears it rather than all at once at halfway. It is not run
     * on between frames: the screen smooths it instead.
     *
     * `seenAt` is when djay last said where the decks are, by this Mac's
     * clock: the moment the positions were true, which is what the frame
     * is stamped with (screen.mjs) rather than when it happens to be sent
     * - up to a packet later, and a packet is a fifth of a beat's flash.
     */
    screen(now) {
      if (!this.live(now)) return null;
      const onAir = judgeOnAir(now);
      const shown = [...decks.values()]
        .filter((d) => d.title || playing(d, now))
        .sort((a, b) => a.number - b.number)
        .map((d) => ({
          deck: d.number,
          title: d.title ?? null,
          artist: d.artist ?? null,
          album: d.album ?? null,
          durationS: d.durationS ?? null,
          timeS: d.timeS ?? null,
          rate: rateOf(d),
          bpm: d.playbackBpm ?? d.songBpm ?? null,
          barPhase: d.barPhase ?? null,
          bar: d.bar ?? null,
          meterDb: d.meterDb ?? null,
          loudnessDb: d.loudnessDb ?? null,
          playing: playing(d, now),
          segment: d.segment ?? null,
          segmentBar: d.segmentBar ?? null,
          upcomingSegment: d.upcomingSegment ?? null,
        }));
      return {
        onAir,
        mixing: this.mixing(now),
        crossfader: crossfader ?? null,
        seenAt: Number.isFinite(positionsAt) ? positionsAt : null,
        decks: shown,
      };
    },

    /**
     * The deck a request goes onto: the one not on air. Null while djay is
     * not sending, while both decks play (a mix - loading onto the deck
     * coming in would replace the song the room is starting to hear), and
     * before anything has played, when neither deck is the idle one yet.
     * With nothing playing, it is the deck that was not on air last: a
     * pause between songs keeps the same two roles.
     */
    idleDeck(now) {
      if (!this.live(now)) return null;
      const going = LOADABLE.filter((n) => playing(deck(n), now));
      if (going.length > 1) return null;
      const onAir = going.length === 1 ? going[0] : judgeOnAir(now);
      if (!LOADABLE.includes(onAir)) return null;
      return LOADABLE.find((n) => n !== onAir);
    },

    /** The deck on air, whether or not it has said what it is playing; null if none yet. */
    onAirDeck(now) {
      return this.live(now) ? judgeOnAir(now) : null;
    },

    /** Loads that finished since `since`, on any deck: `{ deck, title, artist, at }`. */
    loadsSince(since) {
      return [...decks.values()]
        .flatMap((d) => d.loads.filter((load) => load.at >= since).map((load) => ({ deck: d.number, ...load })))
        .sort((a, b) => a.at - b.at);
    },
  };
}

// ---------------------------------------------------------------------------
// Listening.

const ON_AIR_EVERY_MS = 250;
/** How long startup waits to hear djay before carrying on without it. */
const FIRST_PACKET_MS = 1500;

/**
 * Listens for djay on `port`, on this Mac only - a deck reading anyone on
 * the venue's wifi could send would let them say what is on air. Resolves
 * to the listener, or to null when the port cannot be had, saying why.
 * `onReading` gets `{ onAir, remainingMs, seenAt }` each time the song on
 * air changes.
 */
export async function djayOsc({ port = 10000, log, onReading }) {
  const decks = createDecks();
  const socket = dgram.createSocket("udp4");
  let wasLive = false;
  let warned = false;
  let lastSaid;

  socket.on("message", (buf) => {
    let messages;
    try {
      messages = parseOsc(buf);
    } catch (error) {
      if (!warned) log(`OSC: ignoring a packet that is not OSC (${error.message})`);
      warned = true;
      return;
    }
    const now = Date.now();
    for (const { address, args } of messages) decks.handle(address, args, now);
  });

  const ok = await new Promise((resolve) => {
    socket.once("error", (error) => {
      log(`OSC: cannot listen on port ${port} (${error.message}): carrying on without djay's deck readings`);
      resolve(false);
    });
    socket.bind(port, "127.0.0.1", () => resolve(true));
  });
  if (!ok) {
    socket.close();
    return null;
  }
  socket.on("error", (error) => log(`OSC: ${error.message}`));
  log(`OSC: listening on 127.0.0.1:${port} for djay (Settings > Advanced > OSC)`);
  // djay sends fifty times a second when it sends at all, so a moment is
  // enough to know - and a request waiting at startup is then given a
  // deck rather than going out before the first packet.
  for (let waited = 0; waited < FIRST_PACKET_MS && !decks.live(Date.now()); waited += 50) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  if (!decks.live(Date.now())) log("OSC: nothing from djay yet - turn on OSC in djay (Settings > Advanced)");

  const timer = setInterval(() => {
    const now = Date.now();
    const live = decks.live(now);
    if (live !== wasLive) {
      log(live ? "OSC: djay is sending its decks" : "OSC: djay has stopped sending (OSC off, or djay closed)");
      wasLive = live;
    }
    const reading = decks.onAir(now);
    if (!reading) return;
    const key = `${reading.onAir.title}\u0000${reading.onAir.artist ?? ""}`;
    if (key === lastSaid) return;
    lastSaid = key;
    onReading({ onAir: reading.onAir, remainingMs: reading.remainingMs, seenAt: now });
  }, ON_AIR_EVERY_MS);

  return {
    /** Whether djay is sending and has said what is on air. */
    knowsOnAir: () => decks.onAir(Date.now()) !== undefined,
    live: () => decks.live(Date.now()),
    mixing: () => decks.mixing(Date.now()),
    idleDeck: () => decks.idleDeck(Date.now()),
    skipWait: () => decks.skipWait(Date.now()),
    onAirDeck: () => decks.onAirDeck(Date.now()),
    mixSettling: () => decks.mixSettling(Date.now()),
    nothingNext: () => decks.nothingNext(Date.now()),
    loadsSince: (since) => decks.loadsSince(since),
    screen: () => decks.screen(Date.now()),
    stop() {
      clearInterval(timer);
      socket.close();
    },
  };
}
