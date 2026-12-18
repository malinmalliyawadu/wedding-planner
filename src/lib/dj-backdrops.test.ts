import { describe, expect, it } from "vitest";
import { REACT_BITS_PRESETS } from "@/components/react-bits/presets";
import {
  CALM_BELOW_BPM,
  BACKDROPS,
  BACKDROP_LOOKS,
  LOOK_REFS,
  MIN_ALBUM_PHOTOS,
  ROOM_LOOK,
  autoPool,
  backdropFor,
  backdropOf,
  isLeftOut,
  leavesAutoNothing,
  looksFor,
  looksOf,
  parseAutoExcluded,
  parseBackdropChoice,
  roomLook,
  splitLook,
  withLeftOut,
  type AutoExclusion,
  type Backdrop,
  type LookRef,
} from "./dj-backdrops";

/** An album with a wall's worth of photographs, so every backdrop is in play. */
const ALBUM = 40;

const moodOf = (ref: LookRef) => splitLook(ref).look.mood;

/** A night of songs on Auto, alternating slow and fast, each chosen against the one before. */
function night(songs: number, excluded: readonly AutoExclusion[] = []): LookRef[] {
  const shown: LookRef[] = [];
  let previous: LookRef | null = null;
  for (let i = 0; i < songs; i++) {
    previous = backdropFor({
      choice: "auto",
      songKey: `song ${i}`,
      bpm: i % 2 ? 76 : 128,
      previous,
      albumSize: ALBUM,
      excluded,
    });
    shown.push(previous);
  }
  return shown;
}

describe("BACKDROP_LOOKS", () => {
  it("gives every backdrop the room's look first", () => {
    for (const backdrop of BACKDROPS) {
      expect(BACKDROP_LOOKS[backdrop][0].id).toBe(ROOM_LOOK);
      expect(BACKDROP_LOOKS[backdrop][0].mood).toBe(splitLook(roomLook(backdrop)).look.mood);
    }
  });

  it("adds every React Bits preset, under a backdrop that exists, once each", () => {
    for (const [backdrop, { looks }] of Object.entries(REACT_BITS_PRESETS)) {
      expect(BACKDROPS).toContain(backdrop);
      const ids = BACKDROP_LOOKS[backdrop as Backdrop].map(({ id }) => id);
      expect(ids).toEqual([ROOM_LOOK, ...looks.map(({ id }) => id)]);
      expect(new Set(ids).size).toBe(ids.length);
    }
  });

  it("leaves the three backdrops React Bits has no presets for with the room's look alone", () => {
    for (const backdrop of ["satin", "colour-bends", "splash"] as const)
      expect(looksOf(backdrop)).toEqual([roomLook(backdrop)]);
  });

  it("gives a look its own mood where its preset says so, and its backdrop's otherwise", () => {
    expect(moodOf("tunnel:calm")).toBe("calm");
    expect(moodOf("tunnel:warp")).toBe("lively");
    expect(moodOf("waves:rain")).toBe("lively");
    expect(moodOf("starfield:drift")).toBe("calm");
    expect(moodOf("starfield:stardust")).toBe("any");
  });
});

describe("parseBackdropChoice", () => {
  it("reads auto, every backdrop and every look", () => {
    expect(parseBackdropChoice("auto")).toBe("auto");
    for (const backdrop of BACKDROPS) expect(parseBackdropChoice(backdrop)).toBe(backdrop);
    for (const ref of LOOK_REFS) expect(parseBackdropChoice(ref)).toBe(ref);
  });

  it("treats anything else as auto, so a removed backdrop or look does not break the screen", () => {
    expect(parseBackdropChoice("spiral")).toBe("auto");
    expect(parseBackdropChoice("tunnel:nowhere")).toBe("auto");
    expect(parseBackdropChoice(":room")).toBe("auto");
    expect(parseBackdropChoice(null)).toBe("auto");
    expect(parseBackdropChoice(3)).toBe("auto");
  });
});

describe("looksFor", () => {
  it("gives a slow song only calm looks and those that suit anything", () => {
    const pool = looksFor(70, ALBUM);
    expect(pool.length).toBeGreaterThan(0);
    for (const ref of pool) expect(["calm", "any"]).toContain(moodOf(ref));
    expect(pool).toContain("tunnel:calm");
    expect(pool).not.toContain("tunnel:warp");
  });

  it("gives a fast song only lively looks and those that suit anything", () => {
    const pool = looksFor(128, ALBUM);
    for (const ref of pool) expect(["lively", "any"]).toContain(moodOf(ref));
    expect(pool).toContain("waves:rain");
    expect(pool).not.toContain("waves:room");
  });

  it("splits at CALM_BELOW_BPM", () => {
    expect(looksFor(CALM_BELOW_BPM - 1, ALBUM)).toContain("silk:room");
    expect(looksFor(CALM_BELOW_BPM, ALBUM)).not.toContain("silk:room");
  });

  it("leaves the photo wall out until the album has a wall's worth", () => {
    expect(looksFor(70, MIN_ALBUM_PHOTOS - 1).some((ref) => backdropOf(ref) === "photos")).toBe(false);
    expect(looksFor(70, MIN_ALBUM_PHOTOS)).toContain("photos:room");
  });

  it("offers every look when the tempo is not known", () => {
    expect(looksFor(null, ALBUM)).toEqual([...LOOK_REFS]);
    expect(looksFor(0, ALBUM)).toEqual([...LOOK_REFS]);
    expect(looksFor(Number.NaN, ALBUM)).toEqual([...LOOK_REFS]);
  });
});

describe("backdropFor a choice made by hand", () => {
  it("shows a chosen look whatever is playing", () => {
    for (const songKey of [null, "a ballad", "a banger"]) {
      expect(backdropFor({ choice: "tunnel:warp", songKey, bpm: 70, previous: "tunnel:warp", albumSize: ALBUM })).toBe(
        "tunnel:warp",
      );
    }
  });

  it("shows the photo wall when chosen, unless there is not one photograph for it", () => {
    expect(backdropFor({ choice: "photos", songKey: null, bpm: null, previous: null, albumSize: 1 })).toBe(
      "photos:room",
    );
    expect(backdropFor({ choice: "photos:rush", songKey: "a song", bpm: 128, previous: null, albumSize: 1 })).toBe(
      "photos:rush",
    );
    expect(backdropFor({ choice: "photos", songKey: "a song", bpm: 128, previous: null, albumSize: 0 })).toBe(
      "starfield:room",
    );
    expect(backdropFor({ choice: "photos:rush", songKey: "a song", bpm: 128, previous: null, albumSize: 0 })).toBe(
      "starfield:room",
    );
  });

  it("wears a chosen backdrop's room look between songs", () => {
    expect(backdropFor({ choice: "rings", songKey: null, bpm: null, previous: "rings:gyro", albumSize: ALBUM })).toBe(
      "rings:room",
    );
  });

  it("wears one of a chosen backdrop's looks per song, never the same one twice running", () => {
    const seen = new Set<LookRef>();
    let previous: LookRef | null = null;
    for (let i = 0; i < 60; i++) {
      const next = backdropFor({ choice: "rings", songKey: `song ${i}`, bpm: 128, previous, albumSize: ALBUM });
      expect(backdropOf(next)).toBe("rings");
      expect(next).not.toBe(previous);
      seen.add(next);
      previous = next;
    }
    expect([...seen].sort()).toEqual([...looksOf("rings")].sort());
  });

  it("picks the looks of a chosen backdrop that suit the tempo", () => {
    expect(backdropFor({ choice: "tunnel", songKey: "a ballad", bpm: 70, previous: null, albumSize: ALBUM })).toBe(
      "tunnel:calm",
    );
    // The only one that suits, so it stays rather than giving way to a look of the wrong mood.
    expect(
      backdropFor({ choice: "tunnel", songKey: "another", bpm: 70, previous: "tunnel:calm", albumSize: ALBUM }),
    ).toBe("tunnel:calm");
  });

  it("is the same look for the same song after the same look", () => {
    const pick = () =>
      backdropFor({ choice: "aurora", songKey: "song a", bpm: 80, previous: "aurora:veil", albumSize: ALBUM });
    expect(pick()).toBe(pick());
  });
});

describe("backdropFor on Auto", () => {
  it("shows the starfield's room look with nothing on air", () => {
    expect(backdropFor({ choice: "auto", songKey: null, bpm: null, previous: "rings:gyro", albumSize: ALBUM })).toBe(
      "starfield:room",
    );
  });

  it("never picks the photo wall from an album too small for it", () => {
    for (let i = 0; i < 300; i++) {
      const pick = backdropFor({
        choice: "auto",
        songKey: `song ${i}`,
        bpm: 90,
        previous: null,
        albumSize: MIN_ALBUM_PHOTOS - 1,
      });
      expect(backdropOf(pick)).not.toBe("photos");
    }
  });

  it("is the same for the same song after the same look", () => {
    const pick = () =>
      backdropFor({ choice: "auto", songKey: "song a", bpm: 128, previous: "rings:room", albumSize: ALBUM });
    expect(pick()).toBe(pick());
  });

  it("picks a look the tempo suits", () => {
    for (let i = 0; i < 100; i++) {
      const slow = backdropFor({ choice: "auto", songKey: `song ${i}`, bpm: 70, previous: null, albumSize: ALBUM });
      expect(looksFor(70, ALBUM)).toContain(slow);
      const fast = backdropFor({ choice: "auto", songKey: `song ${i}`, bpm: 140, previous: null, albumSize: ALBUM });
      expect(looksFor(140, ALBUM)).toContain(fast);
    }
  });

  it("never shows the same backdrop two songs running, in any look", () => {
    const shown = night(200);
    for (let i = 1; i < shown.length; i++) expect(backdropOf(shown[i])).not.toBe(backdropOf(shown[i - 1]));
  });

  it("uses every backdrop over a long night of songs, and many looks of each", () => {
    const shown = night(2000);
    expect(new Set(shown.map(backdropOf))).toEqual(new Set(BACKDROPS));
    expect(new Set(shown).size).toBeGreaterThan(LOOK_REFS.length * 0.8);
  });

  it("chooses a backdrop before a look, so the backdrops with many presets are not shown far more often", () => {
    const counts = new Map<Backdrop, number>();
    for (const ref of night(4000)) counts.set(backdropOf(ref), (counts.get(backdropOf(ref)) ?? 0) + 1);
    // Satin has the room's look alone; Prism has nine. Shown about as often as each other.
    expect(counts.get("prism")! / counts.get("satin")!).toBeLessThan(2);
  });
});

describe("parseAutoExcluded", () => {
  it("keeps the backdrops and looks it names, each backdrop before its looks, in the order of LOOK_REFS", () => {
    expect(parseAutoExcluded(["waves:rain", "orb", "rings:gyro", "rings:halo"])).toEqual([
      "rings:halo",
      "rings:gyro",
      "orb",
      "waves:rain",
    ]);
  });

  it("drops a look whose whole backdrop is left out, which already says it", () => {
    expect(parseAutoExcluded(["rings:gyro", "rings"])).toEqual(["rings"]);
  });

  it("drops names that are not backdrops or looks, so a retired one is harmless", () => {
    expect(parseAutoExcluded(["spiral", "tunnel", "tunnel:nowhere", 7])).toEqual(["tunnel"]);
  });

  it("is nothing left out for anything that is not a list", () => {
    expect(parseAutoExcluded(null)).toEqual([]);
    expect(parseAutoExcluded("tunnel")).toEqual([]);
  });
});

describe("autoPool", () => {
  it("is every look not left out", () => {
    expect(autoPool([], ALBUM)).toEqual([...LOOK_REFS]);
    expect(autoPool(["tunnel:warp"], ALBUM)).toEqual(LOOK_REFS.filter((ref) => ref !== "tunnel:warp"));
  });

  it("leaves out every look of a backdrop left out whole", () => {
    const pool = autoPool(["tunnel"], ALBUM);
    expect(pool.some((ref) => backdropOf(ref) === "tunnel")).toBe(false);
    expect(pool).toHaveLength(LOOK_REFS.length - looksOf("tunnel").length);
  });

  it("keeps the photo wall back from a small album, left out or not", () => {
    expect(autoPool([], MIN_ALBUM_PHOTOS - 1).some((ref) => backdropOf(ref) === "photos")).toBe(false);
  });

  it("is every look when all were left out, rather than nothing", () => {
    expect(autoPool([...BACKDROPS], ALBUM)).toEqual([...LOOK_REFS]);
    expect(autoPool([...LOOK_REFS], ALBUM)).toEqual([...LOOK_REFS]);
  });

  it("agrees with isLeftOut", () => {
    const excluded: AutoExclusion[] = ["rings", "tunnel:calm"];
    for (const ref of LOOK_REFS) expect(autoPool(excluded, ALBUM).includes(ref)).toBe(!isLeftOut(ref, excluded));
  });
});

describe("Auto with backdrops and looks left out", () => {
  it("never picks one left out", () => {
    const excluded: AutoExclusion[] = ["rings", "tunnel", "silk:velvet", "aurora:room", "orb:halo"];
    for (const ref of night(400, excluded)) expect(isLeftOut(ref, excluded)).toBe(false);
  });

  it("still shows a backdrop or look chosen by hand, left out of Auto or not", () => {
    expect(
      backdropFor({
        choice: "tunnel:warp",
        songKey: "a song",
        bpm: 128,
        previous: null,
        albumSize: ALBUM,
        excluded: ["tunnel"],
      }),
    ).toBe("tunnel:warp");
    expect(
      backdropOf(
        backdropFor({
          choice: "tunnel",
          songKey: "a song",
          bpm: 128,
          previous: null,
          albumSize: ALBUM,
          excluded: ["tunnel"],
        }),
      ),
    ).toBe("tunnel");
  });

  it("falls back to the rest when everything a tempo suits is left out", () => {
    const excluded = LOOK_REFS.filter((ref) => moodOf(ref) !== "lively");
    expect(looksFor(70, ALBUM, excluded)).toEqual(autoPool(excluded, ALBUM));
    const pick = backdropFor({
      choice: "auto",
      songKey: "a ballad",
      bpm: 70,
      previous: null,
      albumSize: ALBUM,
      excluded,
    });
    expect(moodOf(pick)).toBe("lively");
  });

  it("repeats the only one left rather than showing nothing", () => {
    const excluded = LOOK_REFS.filter((ref) => ref !== "orb:comet");
    expect(
      backdropFor({ choice: "auto", songKey: "one", bpm: 128, previous: "orb:comet", albumSize: ALBUM, excluded }),
    ).toBe("orb:comet");
    expect(
      backdropFor({ choice: "auto", songKey: null, bpm: null, previous: "orb:comet", albumSize: ALBUM, excluded }),
    ).toBe("orb:comet");
  });

  it("keeps the look up between songs when the starfield is left out", () => {
    const excluded: AutoExclusion[] = ["starfield"];
    expect(
      backdropFor({ choice: "auto", songKey: null, bpm: null, previous: "rings:gyro", albumSize: ALBUM, excluded }),
    ).toBe("rings:gyro");
    // ...unless that one is left out too, or there was none.
    expect(backdropFor({ choice: "auto", songKey: null, bpm: null, previous: null, albumSize: ALBUM, excluded })).toBe(
      autoPool(excluded, ALBUM)[0],
    );
    expect(
      backdropFor({
        choice: "auto",
        songKey: null,
        bpm: null,
        previous: "rings:gyro",
        albumSize: ALBUM,
        excluded: ["starfield", "rings:gyro"],
      }),
    ).not.toBe("rings:gyro");
  });

  it("shows another of the starfield's looks between songs when only its room look is left out", () => {
    expect(
      backdropFor({
        choice: "auto",
        songKey: null,
        bpm: null,
        previous: "rings:gyro",
        albumSize: ALBUM,
        excluded: ["starfield:room"],
      }),
    ).toBe("starfield:classic");
  });
});

describe("withLeftOut", () => {
  it("leaves out a whole backdrop as the backdrop, dropping any looks of it named one by one", () => {
    expect(withLeftOut(["rings:gyro", "orb"], "rings", true)).toEqual(["rings", "orb"]);
  });

  it("puts a whole backdrop back with every look of it", () => {
    expect(withLeftOut(["rings", "orb"], "rings", false)).toEqual(["orb"]);
    expect(withLeftOut(["rings:gyro", "rings:halo"], "rings", false)).toEqual([]);
  });

  it("leaves out one look by itself", () => {
    expect(withLeftOut(["orb"], "rings:gyro", true)).toEqual(["rings:gyro", "orb"]);
  });

  it("writes a backdrop whose every look is left out as the backdrop", () => {
    let excluded: AutoExclusion[] = [];
    for (const ref of looksOf("rings")) excluded = withLeftOut(excluded, ref, true);
    expect(excluded).toEqual(["rings"]);
  });

  it("puts one look of a backdrop left out whole back in by leaving out the rest one by one", () => {
    expect(withLeftOut(["rings"], "rings:gyro", false)).toEqual(looksOf("rings").filter((ref) => ref !== "rings:gyro"));
  });

  it("puts a look back in", () => {
    expect(withLeftOut(["rings:gyro", "rings:halo"], "rings:gyro", false)).toEqual(["rings:halo"]);
  });

  it("puts back the only look a backdrop has as the backdrop", () => {
    expect(withLeftOut([], "satin:room", true)).toEqual(["satin"]);
    expect(withLeftOut(["satin"], "satin:room", false)).toEqual([]);
  });
});

describe("leavesAutoNothing", () => {
  it("is true only when every look is left out", () => {
    expect(leavesAutoNothing([...BACKDROPS])).toBe(true);
    expect(leavesAutoNothing(BACKDROPS.filter((backdrop) => backdrop !== "orb"))).toBe(false);
    expect(leavesAutoNothing([...BACKDROPS.filter((backdrop) => backdrop !== "orb"), "orb:room"])).toBe(false);
    expect(leavesAutoNothing(parseAutoExcluded([...LOOK_REFS]))).toBe(true);
  });
});
