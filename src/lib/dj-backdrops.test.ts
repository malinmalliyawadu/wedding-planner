import { describe, expect, it } from "vitest";
import {
  CALM_BELOW_BPM,
  BACKDROPS,
  MIN_ALBUM_PHOTOS,
  BACKDROP_INFO,
  autoPool,
  parseAutoExcluded,
  parseBackdropChoice,
  backdropFor,
  backdropsFor,
  type Backdrop,
} from "./dj-backdrops";

/** An album with a wall's worth of photographs, so every backdrop is in play. */
const ALBUM = 40;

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
    const pool = backdropsFor(72, ALBUM);
    expect(pool).toContain("starfield");
    for (const backdrop of pool) expect(["calm", "any"]).toContain(BACKDROP_INFO[backdrop].mood);
    expect(pool.length).toBeGreaterThan(1);
  });

  it("gives a fast song only lively backdrops and the starfield", () => {
    const pool = backdropsFor(128, ALBUM);
    expect(pool).toContain("starfield");
    for (const backdrop of pool) expect(["lively", "any"]).toContain(BACKDROP_INFO[backdrop].mood);
    expect(pool.length).toBeGreaterThan(1);
  });

  it("splits at CALM_BELOW_BPM", () => {
    expect(backdropsFor(CALM_BELOW_BPM - 0.5, ALBUM)).toEqual(backdropsFor(80, ALBUM));
    expect(backdropsFor(CALM_BELOW_BPM, ALBUM)).toEqual(backdropsFor(140, ALBUM));
  });

  it("leaves the photo wall out until the album has a wall's worth", () => {
    for (const bpm of [null, 72, 128]) {
      expect(backdropsFor(bpm, 0)).not.toContain("photos");
      expect(backdropsFor(bpm, MIN_ALBUM_PHOTOS - 1)).not.toContain("photos");
      expect(backdropsFor(bpm, MIN_ALBUM_PHOTOS)).toContain("photos");
    }
  });

  it("offers every backdrop when the tempo is not known", () => {
    expect(backdropsFor(null, ALBUM)).toEqual([...BACKDROPS]);
    expect(backdropsFor(0, ALBUM)).toEqual([...BACKDROPS]);
    expect(backdropsFor(Number.NaN, ALBUM)).toEqual([...BACKDROPS]);
  });
});

describe("backdropFor", () => {
  it("shows a chosen backdrop whatever is playing", () => {
    expect(backdropFor({ choice: "silk", songKey: "abba dancing queen", bpm: 101, previous: null, albumSize: ALBUM })).toBe("silk");
    expect(backdropFor({ choice: "tunnel", songKey: null, bpm: null, previous: "tunnel", albumSize: ALBUM })).toBe("tunnel");
  });

  it("shows the photo wall when chosen, unless there is not one photograph for it", () => {
    expect(backdropFor({ choice: "photos", songKey: "abba dancing queen", bpm: 101, previous: null, albumSize: 1 })).toBe(
      "photos",
    );
    expect(backdropFor({ choice: "photos", songKey: null, bpm: null, previous: null, albumSize: 0 })).toBe("starfield");
  });

  it("never picks the photo wall on auto from an album too small for it", () => {
    for (let i = 0; i < 200; i++) {
      const next = backdropFor({ choice: "auto", songKey: `song ${i}`, bpm: i % 2 ? 80 : 122, previous: null, albumSize: 3 });
      expect(next).not.toBe("photos");
    }
  });

  it("shows the starfield on auto with nothing on air", () => {
    expect(backdropFor({ choice: "auto", songKey: null, bpm: null, previous: "rings", albumSize: ALBUM })).toBe("starfield");
  });

  it("is the same for the same song after the same backdrop", () => {
    const one = backdropFor({ choice: "auto", songKey: "whitney i will always love you", bpm: 68, previous: "starfield", albumSize: ALBUM });
    const two = backdropFor({ choice: "auto", songKey: "whitney i will always love you", bpm: 68, previous: "starfield", albumSize: ALBUM });
    expect(one).toBe(two);
  });

  it("picks from the pool the tempo suits", () => {
    for (let i = 0; i < 50; i++) {
      const slow = backdropFor({ choice: "auto", songKey: `slow song ${i}`, bpm: 70, previous: null, albumSize: ALBUM });
      const fast = backdropFor({ choice: "auto", songKey: `fast song ${i}`, bpm: 126, previous: null, albumSize: ALBUM });
      expect(backdropsFor(70, ALBUM)).toContain(slow);
      expect(backdropsFor(126, ALBUM)).toContain(fast);
    }
  });

  it("never shows the same backdrop two songs running", () => {
    let previous: Backdrop | null = null;
    for (let i = 0; i < 200; i++) {
      const bpm = i % 3 === 0 ? 75 : 124;
      const next = backdropFor({ choice: "auto", songKey: `song ${i}`, bpm, previous, albumSize: ALBUM });
      expect(next).not.toBe(previous);
      previous = next;
    }
  });

  it("uses every backdrop over a long night of songs", () => {
    const seen = new Set<Backdrop>();
    let previous: Backdrop | null = null;
    for (let i = 0; i < 300; i++) {
      previous = backdropFor({ choice: "auto", songKey: `song ${i}`, bpm: i % 2 ? 80 : 122, previous, albumSize: ALBUM });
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
    const pool = autoPool(["tunnel", "starfield"], ALBUM);
    expect(pool).not.toContain("tunnel");
    expect(pool).not.toContain("starfield");
    expect(pool).toHaveLength(BACKDROPS.length - 2);
  });

  it("keeps the photo wall back from a small album, left out or not", () => {
    expect(autoPool([], MIN_ALBUM_PHOTOS - 1)).not.toContain("photos");
    expect(autoPool([], MIN_ALBUM_PHOTOS)).toContain("photos");
    // Everything else left out: the fallback is everything Auto may show, still not the photo wall.
    const allButPhotos = BACKDROPS.filter((backdrop) => backdrop !== "photos");
    expect(autoPool(allButPhotos, 0)).toEqual(allButPhotos);
  });

  it("is every backdrop when all were left out, rather than nothing", () => {
    expect(autoPool([...BACKDROPS], ALBUM)).toEqual([...BACKDROPS]);
  });
});

describe("Auto with backdrops left out", () => {
  const lively = BACKDROPS.filter((backdrop) => BACKDROP_INFO[backdrop].mood === "lively");
  const calm = BACKDROPS.filter((backdrop) => BACKDROP_INFO[backdrop].mood === "calm");

  it("never picks one left out", () => {
    const excluded: Backdrop[] = [...lively.slice(0, 3), ...calm.slice(0, 3)];
    let previous: Backdrop | null = null;
    for (let i = 0; i < 200; i++) {
      previous = backdropFor({ choice: "auto", songKey: `song ${i}`, bpm: i % 2 ? 76 : 128, previous, albumSize: ALBUM, excluded });
      expect(excluded).not.toContain(previous);
    }
  });

  it("still shows a backdrop chosen by hand, left out of Auto or not", () => {
    expect(backdropFor({ choice: "tunnel", songKey: "a song", bpm: 128, previous: null, albumSize: ALBUM, excluded: ["tunnel"] })).toBe(
      "tunnel",
    );
  });

  it("falls back to the rest when everything a tempo suits is left out", () => {
    const excluded = BACKDROPS.filter((backdrop) => BACKDROP_INFO[backdrop].mood !== "lively");
    expect(backdropsFor(70, ALBUM, excluded)).toEqual(autoPool(excluded, ALBUM));
    const pick = backdropFor({ choice: "auto", songKey: "a ballad", bpm: 70, previous: null, albumSize: ALBUM, excluded });
    expect(lively).toContain(pick);
  });

  it("repeats the only one left rather than showing nothing", () => {
    const excluded = BACKDROPS.filter((backdrop) => backdrop !== "orb");
    expect(backdropFor({ choice: "auto", songKey: "one", bpm: 128, previous: "orb", albumSize: ALBUM, excluded })).toBe("orb");
    expect(backdropFor({ choice: "auto", songKey: null, bpm: null, previous: "orb", albumSize: ALBUM, excluded })).toBe("orb");
  });

  it("keeps the backdrop up between songs when the starfield is left out", () => {
    const excluded: Backdrop[] = ["starfield"];
    expect(backdropFor({ choice: "auto", songKey: null, bpm: null, previous: "rings", albumSize: ALBUM, excluded })).toBe("rings");
    // ...unless that one is left out too, or there was none.
    expect(backdropFor({ choice: "auto", songKey: null, bpm: null, previous: null, albumSize: ALBUM, excluded })).toBe(autoPool(excluded, ALBUM)[0]);
    expect(
      backdropFor({ choice: "auto", songKey: null, bpm: null, previous: "rings", albumSize: ALBUM, excluded: ["starfield", "rings"] }),
    ).not.toBe("rings");
  });
});
