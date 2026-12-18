import type { ScreenAnswer, ScreenFrame } from "./dj-screen";

/**
 * The lyrics screen's decks, held by the app between the bridge sending
 * them and the screen hearing them.
 *
 * The screen cannot run on the DJ laptop - djay needs that laptop's
 * focus for the Claude driver - so it cannot read the bridge directly,
 * and the app carries the frames across instead: the bridge posts one
 * to `/api/dj/bridge` the moment something changes and a few times a
 * second besides, and each one is pushed straight on to every screen
 * holding `/wall/screen/decks/live` open. Pushed rather than polled,
 * because a poll stacked on the bridge's own interval made every change
 * - a new song, a pause, a seek - wait on both. Every frame is stamped
 * with when it was true in the app's clock (`clockOffset` on each side),
 * so the trip there costs the words nothing; the screen runs the frame
 * on from that moment.
 *
 * Only the newest frame matters, so this is one slot in memory: no
 * table, no history. Per-process and lost on restart, both fine - the
 * app runs as one container, and the bridge refills it within a second.
 * Kept on `globalThis` because the bridge's route and the screen's are
 * separate bundles, and a module-level value is not certain to be one
 * value across them.
 */

/** A frame older than this means the bridge has stopped sending. */
export const RELAY_STALE_MS = 3000;
/** A screen that asked within this long is watching, and the bridge sends quickly. */
export const RELAY_WATCHING_MS = 10_000;
/**
 * How far a stamp may sit from the app's own clock before it is taken
 * as a bad stamp rather than a slow frame. A bridge that has not yet
 * measured the clock sends none, and is taken as of arrival.
 */
const MAX_FUTURE_MS = 2000;
const MAX_PAST_MS = 30_000;

/** A screen holding the stream open: handed every frame as it lands. */
export type RelayListener = (answer: ScreenAnswer) => void;

export type RelayState = {
  frame: ScreenFrame | null;
  /** When the frame was true, in the app's clock. */
  at: number;
  /** When it arrived. */
  receivedAt: number;
  /** When a screen last asked; -Infinity for never. */
  watchedAt: number;
  /** Screens holding the stream open. */
  listeners: Set<RelayListener>;
};

export function emptyRelay(): RelayState {
  return { frame: null, at: 0, receivedAt: -Infinity, watchedAt: -Infinity, listeners: new Set() };
}

function watching(state: RelayState, now: number): boolean {
  return state.listeners.size > 0 || now - state.watchedAt < RELAY_WATCHING_MS;
}

/**
 * The bridge's frame into the slot, and on to every screen listening.
 * Answers whether a screen is watching.
 */
export function relayFrame(
  state: RelayState,
  frame: ScreenFrame,
  at: number | null,
  now: number,
): { watching: boolean } {
  const plausible = at !== null && at <= now + MAX_FUTURE_MS && at >= now - MAX_PAST_MS;
  state.frame = frame;
  state.at = plausible ? at : now;
  state.receivedAt = now;
  const answer: ScreenAnswer = { now, at: state.at, frame };
  for (const listener of state.listeners) listener(answer);
  return { watching: watching(state, now) };
}

/** What the screen is told: the newest frame unless it has gone stale, and the clock. */
export function readRelay(state: RelayState, now: number): ScreenAnswer {
  state.watchedAt = now;
  const fresh = state.frame !== null && now - state.receivedAt < RELAY_STALE_MS;
  return fresh ? { now, at: state.at, frame: state.frame } : { now, at: null, frame: null };
}

/**
 * A screen starts listening: handed the newest frame at once if there is
 * a fresh one, so it has something to draw before the next arrives, and
 * every frame after. Returns the way to stop, given the time it stops.
 */
export function listenRelay(state: RelayState, listener: RelayListener, now: number): (now: number) => void {
  const current = readRelay(state, now);
  if (current.frame !== null) listener(current);
  state.listeners.add(listener);
  return (stoppedAt) => {
    state.listeners.delete(listener);
    // Still watching for a moment after the last one goes, so a screen
    // reconnecting does not knock the bridge down to its slow rate.
    state.watchedAt = Math.max(state.watchedAt, stoppedAt);
  };
}

const slot = globalThis as typeof globalThis & { __djScreenRelay?: RelayState };

/** The process's one slot. */
export function screenRelay(): RelayState {
  slot.__djScreenRelay ??= emptyRelay();
  // A slot left by an older build (dev reloads keep globalThis) predates the listeners.
  slot.__djScreenRelay.listeners ??= new Set();
  return slot.__djScreenRelay;
}
