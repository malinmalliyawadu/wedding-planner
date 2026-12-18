/**
 * A pretend djay, for trying the whole loop without the laptop: requests
 * go to the end of a line, the way they do in djay's Queue - each "plays" for `songSeconds`, and Skip
 * moves on at once. When its line runs dry it plays something nobody
 * asked for, the way a DJ fills a gap, so the app's handling of that gets
 * exercised too.
 */
export function fakeDriver({ songSeconds = 20, log = console.log } = {}) {
  /** djay's line: the idle deck first, then its Queue. */
  const queue = [];
  let current = null;
  let startedAt = 0;
  let filler = 0;

  function advance() {
    current = queue.shift() ?? { title: `DJ's choice ${++filler}`, artist: "The House Band" };
    startedAt = Date.now();
    log(`[fake] on air: ${current.title}`);
  }

  /** What a look at the decks would show now, time left included. */
  function reading() {
    return { onAir: current, remainingMs: Math.max(0, songSeconds * 1000 - (Date.now() - startedAt)), seenAt: Date.now() };
  }

  return {
    name: `fake (${songSeconds}s songs)`,
    canReadDecks: true,
    watchWhileBusy: true,
    nowPlayingEveryMs: songSeconds * 1000,
    canRestart: true,
    async cue(song) {
      // A song called "missing" is never found, to exercise a failed cue.
      if (/missing/i.test(song.title)) return { ok: false, note: "fake djay never finds a song called missing" };
      const entry = { title: song.title, artist: song.artist };
      queue.push(entry);
      log(`[fake] line: ${queue.map((s) => s.title).join(", ")}`);
      return { ok: true };
    },
    async skip() {
      log(`[fake] skip`);
      advance();
      return reading();
    },
    async nowPlaying() {
      if (current === null || Date.now() - startedAt > songSeconds * 1000) advance();
      return reading();
    },
  };
}
