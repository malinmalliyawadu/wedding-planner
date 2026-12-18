import { describe, expect, it } from "vitest";
import { HOLD_PACE, PULSE_PACE, RESTING_DRIVE, drivePace, driveSwell, type MusicDrive } from "./music-drive";

const drive = (over: Partial<MusicDrive>): MusicDrive => ({ ...RESTING_DRIVE, level: 1, ...over });

describe("drivePace", () => {
  it("is untouched with no drive, as upstream", () => {
    expect(drivePace(null)).toBe(1);
    expect(drivePace(undefined)).toBe(1);
  });

  it("lurches forward on the beat", () => {
    const still = drivePace(drive({}));
    expect(drivePace(drive({ pulse: 1 }))).toBeCloseTo(still * (1 + PULSE_PACE));
  });

  it("all but stops at the top of a hold", () => {
    const still = drivePace(drive({}));
    expect(drivePace(drive({ hold: 1 }))).toBeCloseTo(still * (1 - HOLD_PACE));
    expect(drivePace(drive({ hold: 1 }))).toBeGreaterThan(0);
  });
});

describe("driveSwell", () => {
  it("swells on the beat and draws in on a hold", () => {
    expect(driveSwell(null, 0.2)).toBe(1);
    expect(driveSwell(drive({}), 0.2)).toBe(1);
    expect(driveSwell(drive({ pulse: 1 }), 0.2)).toBeCloseTo(1.2);
    expect(driveSwell(drive({ hold: 1 }), 0.2)).toBeCloseTo(0.8);
  });
});
