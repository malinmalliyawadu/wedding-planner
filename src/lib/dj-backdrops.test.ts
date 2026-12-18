import { describe, expect, it } from "vitest";
import {
  CALM_BELOW_BPM,
  BACKDROPS,
  BACKDROP_INFO,
  autoPool,
  parseAutoExcluded,
  parseBackdropChoice,
  backdropFor,
  backdropsFor,
  type Backdrop,
} from "./dj-backdrops";

describe("parseBackdropChoice", () => {
  it("reads every backdrop and auto", () => {
    for (const backdrop of BACKDROPS) expect(parseBackdropChoice(backdrop)).toBe(backdrop);
    expect(parseBackdropChoice("auto")).toBe("auto");
  });

  it("treats anything else as auto, so a removed backdrop does not break the screen", () => {
    expect(parseBackdropChoice("pillar")).toBe("auto");
    expect(parseBackdropChoice("")).toBe("auto");
    expect(parseBackdropChoice(null)).toBe("auto");
    expect(parseBackdropChoice(3)).toBe("auto");
  });
});

describe("backdropsFor", () => {
  it("gives a slow song only calm backdrops and the starfield", () => {
    const pool = backdropsFor(72);
    expect(pool).toContain("starfield");
    for (const backdrop of pool) expect(["calm", "any"]).toContain(BACKDROP_INFO[backdrop].mood);
    expect(pool.length).toBeGreaterThan(1);
  });

  it("gives a fast song only lively backdrops and the starfield", () => {
    const pool = backdropsFor(128);
    expect(pool).toContain("starfield");
    for (const backdrop of pool) expect(["lively", "any"]).toContain(BACKDROP_INFO[backdrop].mood);
    expect(pool.length).toBeGreaterThan(1);
  });

  it("splits at CALM_BELOW_BPM", () => {
    expect(backdropsFor(CALM_BELOW_BPM - 0.5)).toEqual(backdropsFor(80));
    expect(backdropsFor(CALM_BELOW_BPM)).toEqual(backdropsFor(140));
  });

  it("offers every backdrop when the tempo is not known", () => {
    expect(backdropsFor(null)).toEqual([...BACKDROPS]);
    expect(backdropsFor(0)).toEqual([...BACKDROPS]);
    expect(backdropsFor(Number.NaN)).toEqual([...BACKDROPS]);
  });
});

describe("backdropFor", () => {
  it("shows a chosen backdrop whatever is playing", () => {
    expect(backdropFor({ choice: "silk", songKey: "abba dancing queen", bpm: 101, previous: null })).toBe("silk");
    expect(backdropFor({ choice: "tunnel", songKey: null, bpm: null, previous: "tunnel" })).toBe("tunnel");
  });

  it("shows the starfield on auto with nothing on air", () => {
    expect(backdropFor({ choice: "auto", songKey: null, bpm: null, previous: "rings" })).toBe("starfield");
  });

  it("is the same for the same song after the same backdrop", () => {
    const one = backdropFor({ choice: "auto", songKey: "whitney i will always love you", bpm: 68, previous: "starfield" });
    const two = backdropFor({ choice: "auto", songKey: "whitney i will always love you", bpm: 68, previous: "starfield" });
    expect(one).toBe(two);
  });

  it("picks from the pool the tempo suits", () => {
    for (let i = 0; i < 50; i++) {
      const slow = backdropFor({ choice: "auto", songKey: `slow song ${i}`, bpm: 70, previous: null });
      const fast = backdropFor({ choice: "auto", songKey: `fast song ${i}`, bpm: 126, previous: null });
      expect(backdropsFor(70)).toContain(slow);
      expect(backdropsFor(126)).toContain(fast);
    }
  });

  it("never shows the same backdrop two songs running", () => {
    let previous: Backdrop | null = null;
    for (let i = 0; i < 200; i++) {
      const bpm = i % 3 === 0 ? 75 : 124;
      const next = backdropFor({ choice: "auto", songKey: `song ${i}`, bpm, previous });
      expect(next).not.toBe(previous);
      previous = next;
    }
  });

  it("uses every backdrop over a long night of songs", () => {
    const seen = new Set<Backdrop>();
    let previous: Backdrop | null = null;
    for (let i = 0; i < 300; i++) {
      previous = backdropFor({ choice: "auto", songKey: `song ${i}`, bpm: i % 2 ? 80 : 122, previous });
      seen.add(previous);
    }
    expect([...seen].sort()).toEqual([...BACKDROPS].sort());
  });
});

describe("parseAutoExcluded", () => {
  it("keeps the backdrops it names, in the order of BACKDROPS", () => {
    expect(parseAutoExcluded(["waves", "rings", "waves"])).toEqual(["rings", "waves"]);
  });

  it("drops names that are not backdrops, so a retired one is harmless", () => {
    expect(parseAutoExcluded(["pillar", "tunnel", 3, null])).toEqual(["tunnel"]);
  });

  it("is nothing left out for anything that is not a list", () => {
    expect(parseAutoExcluded(null)).toEqual([]);
    expect(parseAutoExcluded("tunnel")).toEqual([]);
    expect(parseAutoExcluded({})).toEqual([]);
  });
});

describe("autoPool", () => {
  it("is every backdrop not left out", () => {
    const pool = autoPool(["tunnel", "starfield"]);
    expect(pool).not.toContain("tunnel");
    expect(pool).not.toContain("starfield");
    expect(pool).toHaveLength(BACKDROPS.length - 2);
  });

  it("is every backdrop when all were left out, rather than nothing", () => {
    expect(autoPool([...BACKDROPS])).toEqual([...BACKDROPS]);
  });
});

describe("Auto with backdrops left out", () => {
  const lively = BACKDROPS.filter((backdrop) => BACKDROP_INFO[backdrop].mood === "lively");
  const calm = BACKDROPS.filter((backdrop) => BACKDROP_INFO[backdrop].mood === "calm");

  it("never picks one left out", () => {
    const excluded: Backdrop[] = [...lively.slice(0, 3), ...calm.slice(0, 3)];
    let previous: Backdrop | null = null;
    for (let i = 0; i < 200; i++) {
      previous = backdropFor({ choice: "auto", songKey: `song ${i}`, bpm: i % 2 ? 76 : 128, previous, excluded });
      expect(excluded).not.toContain(previous);
    }
  });

  it("still shows a backdrop chosen by hand, left out of Auto or not", () => {
    expect(backdropFor({ choice: "tunnel", songKey: "a song", bpm: 128, previous: null, excluded: ["tunnel"] })).toBe(
      "tunnel",
    );
  });

  it("falls back to the rest when everything a tempo suits is left out", () => {
    const excluded: Backdrop[] = [...calm, "starfield"];
    expect(backdropsFor(70, excluded)).toEqual(autoPool(excluded));
    const pick = backdropFor({ choice: "auto", songKey: "a ballad", bpm: 70, previous: null, excluded });
    expect(lively).toContain(pick);
  });

  it("repeats the only one left rather than showing nothing", () => {
    const excluded = BACKDROPS.filter((backdrop) => backdrop !== "orb");
    expect(backdropFor({ choice: "auto", songKey: "one", bpm: 128, previous: "orb", excluded })).toBe("orb");
    expect(backdropFor({ choice: "auto", songKey: null, bpm: null, previous: "orb", excluded })).toBe("orb");
  });

  it("keeps the backdrop up between songs when the starfield is left out", () => {
    const excluded: Backdrop[] = ["starfield"];
    expect(backdropFor({ choice: "auto", songKey: null, bpm: null, previous: "rings", excluded })).toBe("rings");
    // ...unless that one is left out too, or there was none.
    expect(backdropFor({ choice: "auto", songKey: null, bpm: null, previous: null, excluded })).toBe(autoPool(excluded)[0]);
    expect(
      backdropFor({ choice: "auto", songKey: null, bpm: null, previous: "rings", excluded: ["starfield", "rings"] }),
    ).not.toBe("rings");
  });
});
