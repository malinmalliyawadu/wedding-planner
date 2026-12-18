import type { RefObject } from "react";

/**
 * The music, as a background hears it. The lyrics screen (`/wall/screen`)
 * writes it every frame from djay's on-air deck, and each background reads
 * it inside its own render loop - never as props, because a prop change is
 * a React render and this changes sixty times a second.
 *
 * Every background maps it its own way (a ring breathes, a tunnel speeds
 * up), but from the same four numbers, so a new one plugs in without the
 * screen learning anything about it. A background with no drive behaves
 * exactly as upstream: these are additions, never a change to the default.
 */
export type MusicDrive = {
  /** The deck's loudness, 0 (silent or stopped) to 1, rising fast and falling slowly like a meter's needle. */
  level: number;
  /** A flash on each beat of djay's grid: 1 on the beat, falling away before the next. 0 with no grid. */
  beat: number;
  /**
   * A surge to leap into, 0 to about 1.6: the top of an eight-bar phrase,
   * or a new section of the song, hardest for a drop and none at all for
   * a breakdown (`SECTION_KICK` in `src/lib/dj-sections.ts`). Spent as it
   * is read - the screen sets it and the background's next frame takes
   * it, through `takeKick`.
   */
  kick: number;
  /**
   * Where the song is in its shape, as a multiple of pace: 1 by default,
   * about 0.7 in a breakdown, 1.3 in a drop, and winding up through the
   * bars before one (`sectionEnergy`). Eased, so it never jumps. Applied
   * through `drivePace` alone, so every background follows it and none
   * gets brighter for it.
   */
  energy: number;
};

export type MusicDriveRef = RefObject<MusicDrive | null>;

/** Brightness to multiply by: about 0.55 in silence, up to 2.55 on a loud beat. */
export function driveGlow(drive: MusicDrive | null | undefined): number {
  if (!drive) return 1;
  return 0.55 + drive.level * 1.1 + drive.beat * drive.level * 0.9;
}

/** Pace to multiply by: 0.35 in silence, 1.95 at full level, then scaled by the song's section (`energy`). */
export function drivePace(drive: MusicDrive | null | undefined): number {
  if (!drive) return 1;
  return (0.35 + drive.level * 1.6) * drive.energy;
}

/** The waiting kick, if any, and spends it. 0 when there is none. */
export function takeKick(drive: MusicDrive | null | undefined): number {
  if (!drive || !(drive.kick > 0)) return 0;
  const kick = drive.kick;
  drive.kick = 0;
  return kick;
}

/**
 * The nth of an evenly spread run of points over the unit square, each 0 to 1 (the plastic
 * number's 2D sequence). For a background that places something per beat - a ripple, a pulse -
 * across the whole picture: each lands well away from the last few and the run covers the frame
 * evenly, which random spots do not.
 */
export function spreadPoint(n: number): [number, number] {
  return [(0.5 + n * 0.7548776662) % 1, (0.5 + n * 0.569840291) % 1];
}
