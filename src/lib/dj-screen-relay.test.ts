import { describe, expect, it } from "vitest";
import type { ScreenAnswer, ScreenFrame } from "./dj-screen";
import {
  RELAY_STALE_MS,
  RELAY_WATCHING_MS,
  emptyRelay,
  listenRelay,
  readRelay,
  relayFrame,
} from "./dj-screen-relay";

const frame: ScreenFrame = { decks: null, song: { title: "Dancing Queen", artist: "ABBA" } };

describe("the screen relay", () => {
  it("hands the screen the newest frame with its stamp and the app's clock", () => {
    const state = emptyRelay();
    relayFrame(state, frame, 9_900, 10_000);
    expect(readRelay(state, 10_200)).toEqual({ now: 10_200, at: 9_900, frame });
  });

  it("says nothing once the bridge has stopped sending", () => {
    const state = emptyRelay();
    expect(readRelay(state, 10_000)).toEqual({ now: 10_000, at: null, frame: null });
    relayFrame(state, frame, 10_000, 10_000);
    expect(readRelay(state, 10_000 + RELAY_STALE_MS - 1).frame).toEqual(frame);
    expect(readRelay(state, 10_000 + RELAY_STALE_MS).frame).toBeNull();
  });

  it("tells the bridge a screen is watching only while one keeps asking", () => {
    const state = emptyRelay();
    expect(relayFrame(state, frame, null, 1_000)).toEqual({ watching: false });
    readRelay(state, 2_000);
    expect(relayFrame(state, frame, null, 2_250)).toEqual({ watching: true });
    expect(relayFrame(state, frame, null, 2_000 + RELAY_WATCHING_MS)).toEqual({ watching: false });
  });

  it("takes a frame with no stamp, or an impossible one, as of its arrival", () => {
    const state = emptyRelay();
    relayFrame(state, frame, null, 50_000);
    expect(readRelay(state, 50_100).at).toBe(50_000);
    relayFrame(state, frame, 50_000 + 60_000, 50_200);
    expect(readRelay(state, 50_300).at).toBe(50_200);
    relayFrame(state, frame, 50_000 - 60_000, 50_400);
    expect(readRelay(state, 50_500).at).toBe(50_400);
  });

  it("pushes every frame to the screens listening, the newest first if it is fresh", () => {
    const state = emptyRelay();
    relayFrame(state, frame, 9_900, 10_000);
    const heard: ScreenAnswer[] = [];
    const stop = listenRelay(state, (answer) => heard.push(answer), 10_100);
    expect(heard).toEqual([{ now: 10_100, at: 9_900, frame }]);
    const next: ScreenFrame = { decks: null, song: { title: "Waterloo", artist: "ABBA" } };
    relayFrame(state, next, 10_150, 10_200);
    expect(heard.at(-1)).toEqual({ now: 10_200, at: 10_150, frame: next });
    stop(10_300);
    relayFrame(state, frame, 10_350, 10_400);
    expect(heard).toHaveLength(2);
  });

  it("hands a screen that starts listening nothing stale", () => {
    const state = emptyRelay();
    relayFrame(state, frame, 10_000, 10_000);
    const heard: ScreenAnswer[] = [];
    listenRelay(state, (answer) => heard.push(answer), 10_000 + RELAY_STALE_MS);
    expect(heard).toEqual([]);
  });

  it("counts a screen listening as watching, and for a while after it goes", () => {
    const state = emptyRelay();
    const stop = listenRelay(state, () => {}, 1_000);
    expect(relayFrame(state, frame, null, 1_000 + RELAY_WATCHING_MS * 3)).toEqual({ watching: true });
    stop(50_000);
    expect(relayFrame(state, frame, null, 50_000 + RELAY_WATCHING_MS - 1)).toEqual({ watching: true });
    expect(relayFrame(state, frame, null, 50_000 + RELAY_WATCHING_MS)).toEqual({ watching: false });
  });
});
