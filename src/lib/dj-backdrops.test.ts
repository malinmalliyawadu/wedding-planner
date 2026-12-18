import { describe, expect, it } from "vitest";
import {
  CALM_BELOW_BPM,
  BACKDROPS,
  MIN_ALBUM_PHOTOS,
  BACKDROP_INFO,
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
    expect(parseBackdropChoice("aurora")).toBe("auto");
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

  it("uses every backdrop over a night of songs", () => {
    const seen = new Set<Backdrop>();
    let previous: Backdrop | null = null;
    for (let i = 0; i < 100; i++) {
      previous = backdropFor({ choice: "auto", songKey: `song ${i}`, bpm: i % 2 ? 80 : 122, previous, albumSize: ALBUM });
      seen.add(previous);
    }
    expect([...seen].sort()).toEqual([...BACKDROPS].sort());
  });
});
