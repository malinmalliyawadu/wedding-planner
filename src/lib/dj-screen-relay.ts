import type { ScreenAnswer, ScreenFrame } from "./dj-screen";

/**
 * The lyrics screen's decks, held by the app between the bridge sending
 * them and the screen asking.
 *
 * The screen cannot run on the DJ laptop - djay needs that laptop's
 * focus for the Claude driver - so it cannot read the bridge directly,
 * and the app carries the frames across instead: the bridge posts one
 * to `/api/dj/bridge` a few times a second while a screen is watching,
 * the screen polls `/wall/screen/decks`. Every frame is stamped with
 * when it was true in the app's clock (`clockOffset` on each side), so
 * the trip there and back costs the words nothing; the screen runs the
 * frame on from that moment.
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

export type RelayState = {
  frame: ScreenFrame | null;
  /** When the frame was true, in the app's clock. */
  at: number;
  /** When it arrived. */
  receivedAt: number;
  /** When a screen last asked; -Infinity for never. */
  watchedAt: number;
};

export function emptyRelay(): RelayState {
  return { frame: null, at: 0, receivedAt: -Infinity, watchedAt: -Infinity };
}

/** The bridge's frame into the slot. Answers whether a screen is watching. */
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
  return { watching: now - state.watchedAt < RELAY_WATCHING_MS };
}

/** What the screen is told: the newest frame unless it has gone stale, and the clock. */
export function readRelay(state: RelayState, now: number): ScreenAnswer {
  state.watchedAt = now;
  const fresh = state.frame !== null && now - state.receivedAt < RELAY_STALE_MS;
  return fresh ? { now, at: state.at, frame: state.frame } : { now, at: null, frame: null };
}

const slot = globalThis as typeof globalThis & { __djScreenRelay?: RelayState };

/** The process's one slot. */
export function screenRelay(): RelayState {
  slot.__djScreenRelay ??= emptyRelay();
  return slot.__djScreenRelay;
}
