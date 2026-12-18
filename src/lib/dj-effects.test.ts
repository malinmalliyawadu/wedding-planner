import { describe, expect, it } from "vitest";
import {
  EFFECT_TTL_MS,
  MAX_EFFECTS,
  MAX_EFFECT_NAME,
  effectLabel,
  effectList,
  isEffectName,
  isFresh,
  pressState,
} from "./dj-effects";

const T0 = new Date("2027-03-20T08:00:00Z");
const later = (ms: number) => new Date(T0.getTime() + ms);

describe("isEffectName", () => {
  it("takes lower case, digits and single dashes", () => {
    for (const name of ["alarm", "echo-out", "fx1-deck2", "a"]) expect(isEffectName(name)).toBe(true);
  });

  it("refuses anything that would not make a clean label", () => {
    for (const name of ["", "Alarm", "echo out", "echo--out", "-alarm", "alarm-", "air_horn", "é", 3, null]) {
      expect(isEffectName(name)).toBe(false);
    }
    expect(isEffectName("a".repeat(MAX_EFFECT_NAME))).toBe(true);
    expect(isEffectName("a".repeat(MAX_EFFECT_NAME + 1))).toBe(false);
  });
});

describe("effectList", () => {
  it("keeps the laptop's order and each name once", () => {
    expect(effectList(["rocket", "alarm", "rocket", "echo-out"])).toEqual(["rocket", "alarm", "echo-out"]);
  });

  it("drops names that are not names, and stops at the cap", () => {
    expect(effectList(["alarm", "Not One", ""])).toEqual(["alarm"]);
    const many = Array.from({ length: MAX_EFFECTS + 5 }, (_, i) => `fx${i}`);
    expect(effectList(many)).toHaveLength(MAX_EFFECTS);
  });
});

describe("effectLabel", () => {
  it("turns dashes into spaces and capitalises the first letter only", () => {
    expect(effectLabel("echo-out")).toBe("Echo out");
    expect(effectLabel("alarm")).toBe("Alarm");
    expect(effectLabel("fx1-deck2")).toBe("Fx1 deck2");
  });
});

describe("isFresh", () => {
  it("holds a press for the TTL and not a moment longer", () => {
    expect(isFresh(T0, T0)).toBe(true);
    expect(isFresh(T0, later(EFFECT_TTL_MS - 1))).toBe(true);
    expect(isFresh(T0, later(EFFECT_TTL_MS))).toBe(false);
  });

  it("does not count a press from the future as fresh", () => {
    // A clock that went backwards is not a reason to fire.
    expect(isFresh(later(1000), T0)).toBe(false);
  });
});

describe("pressState", () => {
  it("is sent once the laptop collected it, however long ago", () => {
    expect(pressState({ name: "alarm", requestedAt: T0, sentAt: later(500) }, later(60_000))).toBe("sent");
  });

  it("waits within the TTL and is missed after it", () => {
    const press = { name: "alarm", requestedAt: T0, sentAt: null };
    expect(pressState(press, later(2000))).toBe("waiting");
    expect(pressState(press, later(EFFECT_TTL_MS))).toBe("missed");
  });
});
