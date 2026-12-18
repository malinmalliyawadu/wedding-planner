/**
 * A pretend djay, for trying the whole loop without the laptop. It works
 * the way djay does with Automix playing the Wedding playlist: one song
 * on air, one on the idle deck, and the playlist behind them. A request
 * is loaded onto the idle deck, over the playlist song there, and plays
 * next; each song "plays" for `songSeconds`, Skip moves on at once, and
 * the freed deck is refilled from the playlist - so the app's handling of
 * songs nobody asked for gets exercised too.
 *
 * It has no OSC, so the bridge takes its word for which deck is idle and
 * cannot check the load: the driver says deck 2 every time, and the fake
 * puts the request in the one idle slot whatever it is told.
 */
export function fakeDriver({ songSeconds = 20, log = console.log } = {}) {
  let playlist = 0;
  const fromPlaylist = () => ({ title: `Wedding playlist ${++playlist}`, artist: "The House Band" });
  let current = null;
  let idle = fromPlaylist();
  let startedAt = 0;

  function advance() {
    current = idle;
    idle = fromPlaylist();
    startedAt = Date.now();
    log(`[fake] on air: ${current.title}; next: ${idle.title}`);
  }

  /** What a look at the decks would show now, time left included. */
  function reading() {
    return { onAir: current, remainingMs: Math.max(0, songSeconds * 1000 - (Date.now() - startedAt)), seenAt: Date.now() };
  }

  return {
    name: `fake (${songSeconds}s songs)`,
    canReadDecks: true,
    seesDecks: true,
    watchWhileBusy: true,
    nowPlayingEveryMs: songSeconds * 1000,
    canRestart: true,
    /** In place of djay's load keys: the slot is filled in `cue`. */
    async pressLoad() {},
    async cue(song, { load }) {
      // A song called "missing" is never found, to exercise a failed cue.
      if (/missing/i.test(song.title)) return { ok: false, note: "fake djay never finds a song called missing" };
      const loaded = await load(2);
      if (!loaded.ok) return { ok: false, note: loaded.note };
      idle = { title: song.title, artist: song.artist };
      log(`[fake] next: ${idle.title}`);
      return { ok: true };
    },
    async restart() {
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
