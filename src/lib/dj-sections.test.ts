import { describe, expect, it } from "vitest";
import {
  BUILD_BARS,
  BUILD_PEAK,
  DROP_SURGE,
  HOLD_BARS,
  SECTION_BEAT,
  UNKNOWN_SECTION_BEAT,
  dropHold,
  energyOnSection,
  sectionBeat,
  HOLD_MAX_BARS,
  SECTION_ENERGY,
  SECTION_KICK,
  SECTIONS,
  UNKNOWN_SECTION_KICK,
  asHeard,
  easeEnergy,
  followSection,
  parseSection,
  sectionEnergy,
  type SectionReading,
  type SectionState,
} from "./dj-sections";

const reading = (segment: string | number | null, upcoming: string | number | null, bar: number | null, deck = 1): SectionReading => ({
  deck,
  segment,
  upcoming,
  bar,
});

/** Runs readings through `followSection`, returning each frame's kick. */
function follow(readings: (SectionReading | null)[]): { state: SectionState | null; kicks: (number | null)[] } {
  let state: SectionState | null = null;
  const kicks: (number | null)[] = [];
  for (const r of readings) {
    const next = followSection(state, r);
    state = next.state;
    kicks.push(next.kick);
  }
  return { state, kicks };
}

describe("parseSection", () => {
  it("reads every name in djay's own spelling", () => {
    for (const name of SECTIONS) expect(parseSection(name)).toBe(name);
  });

  it("forgives case, spaces and hyphens", () => {
    expect(parseSection("drop")).toBe("Drop");
    expect(parseSection("Build up")).toBe("Buildup");
    expect(parseSection("prechorus")).toBe("Pre-Chorus");
    expect(parseSection(" PRE CHORUS ")).toBe("Pre-Chorus");
  });

  it("does not guess at a name it does not know, or at a number", () => {
    expect(parseSection("Hook")).toBeNull();
    expect(parseSection(5)).toBeNull();
    expect(parseSection("")).toBeNull();
    expect(parseSection(null)).toBeNull();
    expect(parseSection(undefined)).toBeNull();
  });
});

describe("the tables", () => {
  it("give every section a kick and a pace", () => {
    for (const name of SECTIONS) {
      expect(SECTION_KICK[name]).toBeGreaterThanOrEqual(0);
      expect(SECTION_ENERGY[name]).toBeGreaterThan(0);
    }
  });

  it("put the drop at the top of both", () => {
    for (const name of SECTIONS) {
      expect(SECTION_KICK.Drop).toBeGreaterThanOrEqual(SECTION_KICK[name]);
      expect(SECTION_ENERGY.Drop).toBeGreaterThanOrEqual(SECTION_ENERGY[name]);
    }
  });

  it("never burst into a section where the music falls away", () => {
    expect(SECTION_KICK.Breakdown).toBe(0);
    expect(SECTION_KICK.Break).toBe(0);
    expect(SECTION_KICK.Outro).toBe(0);
  });
});

describe("followSection", () => {
  it("kicks on each change, by what begins (Clarity, as djay 6.0.2 sent it)", () => {
    const { kicks } = follow([
      reading("Drop", "Chorus", 39),
      reading("Drop", "Chorus", 40),
      reading("Chorus", "Breakdown", 54),
      reading("Breakdown", "Verse", 62),
      reading("Verse", "Pre-Chorus", 66),
      reading("Pre-Chorus", "Chorus", 82),
      reading("Chorus", "Buildup", 90),
      reading("Buildup", "Drop", 98),
      reading("Drop", "Chorus", 106),
    ]);
    expect(kicks).toEqual([
      null, // arriving part way through a drop is not the drop landing
      null,
      SECTION_KICK.Chorus,
      0, // the breakdown has its say: no burst, not even the phrase's
      SECTION_KICK.Verse,
      SECTION_KICK["Pre-Chorus"],
      SECTION_KICK.Chorus,
      SECTION_KICK.Buildup,
      SECTION_KICK.Drop,
    ]);
  });

  it("does not kick on the handover to the other deck", () => {
    const { kicks, state } = follow([reading("Outro", null, 120, 1), reading("Intro", "Verse", 0, 2)]);
    expect(kicks).toEqual([null, null]);
    expect(state?.deck).toBe(2);
    expect(state?.startBar).toBe(0);
  });

  it("forgets the section while nothing is playing or djay has none", () => {
    const { kicks, state } = follow([reading("Verse", "Chorus", 10), null, reading("Chorus", "Drop", 20)]);
    expect(kicks).toEqual([null, null, null]);
    expect(state?.section).toBe("Chorus");
    expect(follow([reading("Verse", null, 10), reading(null, null, 12)]).state).toBeNull();
  });

  it("still kicks for a name it does not know, as every change used to", () => {
    const { kicks, state } = follow([reading("Verse", null, 10), reading("Hook", null, 18)]);
    expect(kicks).toEqual([null, UNKNOWN_SECTION_KICK]);
    expect(state?.section).toBeNull();
    expect(state?.raw).toBe("Hook");
  });

  it("keeps the same state object while nothing about it changes", () => {
    const first = followSection(null, reading("Verse", "Chorus", 10)).state;
    expect(followSection(first, reading("Verse", "Chorus", 11)).state).toBe(first);
  });

  it("picks up a start bar it did not have, and a new upcoming section", () => {
    const first = followSection(null, reading("Breakdown", null, null)).state;
    const second = followSection(first, reading("Breakdown", "Drop", 70));
    expect(second.kick).toBeNull();
    expect(second.state).toMatchObject({ startBar: 70, upcoming: "Drop" });
  });
});

describe("sectionEnergy", () => {
  const state = (section: string, upcoming: string | null, startBar: number | null): SectionState =>
    followSection(null, reading(section, upcoming, startBar)).state!;

  it("is 1 with no section, as the backdrop moved before", () => {
    expect(sectionEnergy(null, 10)).toBe(1);
    expect(sectionEnergy(state("Hook", null, 10), 12)).toBe(1);
  });

  it("is the section's own pace", () => {
    expect(sectionEnergy(state("Chorus", "Breakdown", 54), 58)).toBe(SECTION_ENERGY.Chorus);
    expect(sectionEnergy(state("Breakdown", "Verse", 62), 64)).toBe(SECTION_ENERGY.Breakdown);
  });

  it("winds up through a build and holds at the top", () => {
    const build = state("Buildup", "Drop", 98);
    expect(sectionEnergy(build, 98)).toBe(SECTION_ENERGY.Buildup);
    expect(sectionEnergy(build, 98 + BUILD_BARS / 2)).toBeCloseTo((SECTION_ENERGY.Buildup + BUILD_PEAK) / 2);
    expect(sectionEnergy(build, 98 + BUILD_BARS)).toBe(BUILD_PEAK);
    expect(sectionEnergy(build, 98 + BUILD_BARS * 2)).toBe(BUILD_PEAK);
  });

  it("winds up through a breakdown that leads into the drop", () => {
    const breakdown = state("Breakdown", "Drop", 40);
    expect(sectionEnergy(breakdown, 40)).toBe(SECTION_ENERGY.Breakdown);
    expect(sectionEnergy(breakdown, 40 + BUILD_BARS)).toBe(BUILD_PEAK);
  });

  it("does not wind up a breakdown that leads somewhere else", () => {
    expect(sectionEnergy(state("Breakdown", "Verse", 40), 40 + BUILD_BARS)).toBe(SECTION_ENERGY.Breakdown);
  });

  it("starts a build from the bottom when the bar is not known", () => {
    expect(sectionEnergy(state("Buildup", "Drop", null), 120)).toBe(SECTION_ENERGY.Buildup);
    expect(sectionEnergy(state("Buildup", "Drop", 98), null)).toBe(SECTION_ENERGY.Buildup);
  });

  it("does not run backwards on a seek before the build began", () => {
    expect(sectionEnergy(state("Buildup", "Drop", 98), 90)).toBe(SECTION_ENERGY.Buildup);
  });
});

describe("easeEnergy", () => {
  it("rises quickly and falls slowly", () => {
    const up = easeEnergy(1, 1.3, 300) - 1;
    const down = 1.3 - easeEnergy(1.3, 1, 300);
    expect(up).toBeGreaterThan(down * 4);
  });

  it("stays put with no time passing", () => {
    expect(easeEnergy(1, 1.3, 0)).toBe(1);
  });
});

describe("asHeard", () => {
  /** Runs (reading, segmentBar) pairs through `asHeard` and then `followSection`, as the frame loop does. */
  function heard(frames: [SectionReading | null, number | null][]) {
    let shown: SectionReading | null = null;
    let state: SectionState | null = null;
    return frames.map(([fresh, beganOn]) => {
      shown = asHeard(shown, fresh, beganOn);
      const next = followSection(state, shown);
      state = next.state;
      return { segment: shown?.segment ?? null, kick: next.kick };
    });
  }

  it("holds a new section until the bar it began on comes round on screen", () => {
    // With a sound delay the frame naming bar 30's Chorus arrives while bar 29 is still drawn.
    const frames = heard([
      [reading("Pre-Chorus", "Chorus", 29), 22],
      [reading("Chorus", "Drop", 29), 30],
      [reading("Chorus", "Drop", 29), 30],
      [reading("Chorus", "Drop", 30), 30],
      [reading("Chorus", "Drop", 30), 30],
    ]);
    expect(frames.map((f) => f.segment)).toEqual(["Pre-Chorus", "Pre-Chorus", "Pre-Chorus", "Chorus", "Chorus"]);
    expect(frames.map((f) => f.kick)).toEqual([null, null, null, SECTION_KICK.Chorus, null]);
  });

  it("holds nothing when the frame arrives after its downbeat is drawn", () => {
    expect(heard([[reading("Pre-Chorus", "Chorus", 29), 22], [reading("Chorus", "Drop", 30), 30]])[1]).toEqual({
      segment: "Chorus",
      kick: SECTION_KICK.Chorus,
    });
  });

  it("lets a section through at once when it is not known where it began, or that is far off", () => {
    const fresh = reading("Breakdown", "Drop", 33);
    const shown = reading("Chorus", "Drop", 33);
    expect(asHeard(shown, fresh, null)).toBe(fresh);
    // A jump back through the song leaves the last section's start ahead of the screen.
    expect(asHeard(shown, reading("Verse", "Chorus", 12), 12 + HOLD_MAX_BARS + 1)?.segment).toBe("Verse");
  });

  it("never holds the next song back from the handover, or a screen just arriving", () => {
    expect(asHeard(reading("Outro", null, 90, 1), reading("Intro", "Verse", 0, 2), 1)?.segment).toBe("Intro");
    expect(asHeard(null, reading("Chorus", "Drop", 29), 30)?.segment).toBe("Chorus");
    expect(asHeard(reading("Chorus", "Drop", 29), null, 30)).toBeNull();
  });
});

describe("sectionBeat", () => {
  const state = (section: string, upcoming: string | null, startBar: number | null): SectionState =>
    followSection(null, reading(section, upcoming, startBar)).state!;

  it("is middling for a song djay has not analysed", () => {
    expect(sectionBeat(null, 10)).toBe(UNKNOWN_SECTION_BEAT);
    expect(sectionBeat(state("Hook", null, 10), 12)).toBe(UNKNOWN_SECTION_BEAT);
  });

  it("hits hardest in a drop and not at all in a breakdown", () => {
    expect(sectionBeat(state("Drop", "Breakdown", 40), 42)).toBe(1);
    expect(sectionBeat(state("Breakdown", "Verse", 40), 42)).toBe(0);
    for (const section of SECTIONS) expect(SECTION_BEAT[section]).toBeLessThanOrEqual(SECTION_BEAT.Drop);
  });

  it("finds the beat again as a breakdown winds up into the drop", () => {
    const breakdown = state("Breakdown", "Drop", 40);
    expect(sectionBeat(breakdown, 40)).toBe(0);
    expect(sectionBeat(breakdown, 40 + BUILD_BARS / 2)).toBeCloseTo(SECTION_BEAT.Buildup / 2);
    expect(sectionBeat(breakdown, 40 + BUILD_BARS)).toBe(SECTION_BEAT.Buildup);
  });

  it("never takes the beat down through a build", () => {
    expect(sectionBeat(state("Chorus", "Drop", 40), 40 + BUILD_BARS)).toBe(SECTION_BEAT.Chorus);
  });
});

describe("dropHold", () => {
  const state = (section: string, upcoming: string | null): SectionState =>
    followSection(null, reading(section, upcoming, 0)).state!;
  const build = state("Buildup", "Drop");

  it("gathers over the last bar before the next phrase line", () => {
    // A build that began on bar 22 is due to drop on 30.
    expect(dropHold(build, 22, null, 28.9)).toBe(0);
    expect(dropHold(build, 22, null, 29)).toBe(0);
    expect(dropHold(build, 22, null, 29.5)).toBeCloseTo(0.25);
    expect(dropHold(build, 22, null, 29.99)).toBeGreaterThan(0.97);
    // And lets go on the downbeat itself.
    expect(dropHold(build, 22, null, 30)).toBe(0);
  });

  it("guesses again at the next phrase line when the build is longer", () => {
    expect(dropHold(build, 22, null, 30.5)).toBe(0);
    expect(dropHold(build, 22, null, 37.5)).toBeCloseTo(0.25);
  });

  it("uses the drop's bar when a frame has already named it", () => {
    expect(dropHold(build, null, 33, 32.5)).toBeCloseTo(0.25);
    expect(dropHold(build, 22, 33, 29.5)).toBe(0);
  });

  it("holds only before a drop", () => {
    expect(dropHold(state("Breakdown", "Verse"), 22, null, 29.5)).toBe(0);
    expect(dropHold(state("Drop", "Drop"), 22, null, 29.5)).toBe(0);
    expect(dropHold(null, 22, null, 29.5)).toBe(0);
  });

  it("does not guess with nothing to count from", () => {
    expect(dropHold(build, null, null, 29.5)).toBe(0);
    expect(dropHold(build, 22, null, null)).toBe(0);
    // A seek back before the section began.
    expect(dropHold(build, 22, null, 21.5)).toBe(0);
  });

  it("follows the planner's dial: shallower below 1, still for longer above it", () => {
    expect(dropHold(build, 22, null, 29.5, 0)).toBe(0);
    expect(dropHold(build, 22, null, 29.5, 0.5)).toBeCloseTo(0.125);
    expect(dropHold(build, 22, null, 29.5, 2)).toBeCloseTo(0.5);
    expect(dropHold(build, 22, null, 29.9, 2)).toBe(1);
    expect(dropHold(build, 22, null, 28.5, 2)).toBe(0);
  });

  it("takes HOLD_BARS to gather", () => {
    expect(dropHold(build, 22, null, 30 - HOLD_BARS - 0.01)).toBe(0);
  });
});

describe("energyOnSection", () => {
  it("leaps as a drop lands and leaves everything else alone", () => {
    expect(energyOnSection(1.2, "Drop")).toBe(DROP_SURGE);
    expect(energyOnSection(2.2, "Drop")).toBe(2.2);
    expect(energyOnSection(1.2, "Chorus")).toBe(1.2);
    expect(energyOnSection(1.2, null)).toBe(1.2);
  });

  it("leaps as far as the planner's dial says, from the drop's own pace", () => {
    expect(energyOnSection(1, "Drop", 0)).toBe(SECTION_ENERGY.Drop);
    expect(energyOnSection(1, "Drop", 2)).toBeCloseTo(SECTION_ENERGY.Drop + 2 * (DROP_SURGE - SECTION_ENERGY.Drop));
    expect(energyOnSection(1, "Drop", -1)).toBe(SECTION_ENERGY.Drop);
  });
});
