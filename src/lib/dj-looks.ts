/**
 * How a backdrop wears one of React Bits' presets on the lyrics screen.
 * Pure and tested; `backdrop.tsx` hands it the props it has always given
 * a backdrop - the room's tuning - and draws whatever comes back.
 *
 * The room's tuning and a preset are both written as changes from
 * upstream's defaults: the room's to put the room's colours on it, turn
 * the pointer off and keep anything bright from crossing the words, the
 * preset's to make another picture. So a look applies both:
 *
 * - **Colours are the preset's.** Every colour prop its look has
 *   (`base` and the preset's changes together) replaces the room's. The
 *   couple asked for the presets as React Bits draws them; readability is
 *   held by the dimming below and by the words' own shade.
 * - **Shape comes only from what the preset changes.** A prop the
 *   preset leaves alone keeps the room's value, so a preset that says
 *   nothing about how bright the glow is keeps the room's dimmed one.
 * - **Where both change the same number, the changes compose**: scaled
 *   for a magnitude (the room's glow is 0.4 of upstream's and the preset
 *   doubles upstream's, so the look's is 0.8), added for an angle. That
 *   is what keeps the room's reasons: the room made the orb nearly twice
 *   upstream's size so its ring frames the words rather than sitting
 *   behind them, and "Halo" making it a third bigger again must not undo
 *   that by setting it back to 1.35.
 * - **A switch the room sets is the room's.** Every one is the pointer or
 *   a click effect turned off, and nobody touches a projector.
 *
 * `LOOK_TWEAKS` is for the few looks that still needed a hand once they
 * had been seen behind a sung line.
 */

import { REACT_BITS_PRESETS, type BackdropPresets, type PresetProps } from "@/components/react-bits/presets";
import { ROOM_LOOK, type Backdrop, type LookRef } from "./dj-backdrops";

const PRESETS: Partial<Record<Backdrop, BackdropPresets>> = REACT_BITS_PRESETS;

/** A prop that sets a colour - which the look takes whole, room or no room. */
export function isColourProp(key: string): boolean {
  return /[cC]olou?r(s|\d)?$|^colorStops$|Gradient$|^background$|^hue|^saturation$|^spectrum$|^colorFrequency$/.test(
    key,
  );
}

/** A prop measured as an angle or a position, which composes by adding rather than scaling. */
function isAngular(key: string): boolean {
  return /rotation|Rotation|angle|Angle|tilt|Tilt|Deg$|offset|Offset/.test(key);
}

/**
 * Hand adjustments per look, applied last, for what the rules above get
 * wrong for one preset. Each says why.
 */
export const LOOK_TWEAKS: Partial<Record<LookRef, PresetProps>> = {};

/**
 * The props to draw `backdrop` in look `look` with, given the room's.
 * The room's look, or a look the backdrop does not have, is the room's
 * props unchanged.
 */
export function wearLook<P extends object>(backdrop: Backdrop, look: string, room: P): P {
  const preset = look === ROOM_LOOK ? undefined : PRESETS[backdrop]?.looks.find(({ id }) => id === look);
  if (!preset) return room;
  const base = PRESETS[backdrop]!.base;
  const roomProps = room as Record<string, unknown>;
  const out: Record<string, unknown> = { ...roomProps };
  const full: Record<string, unknown> = { ...base, ...preset.changes };

  for (const [key, value] of Object.entries(full)) {
    const roomValue = roomProps[key];
    if (typeof roomValue === "boolean") continue;
    if (isColourProp(key)) {
      out[key] = value;
      continue;
    }
    if (!(key in preset.changes)) continue;
    const from = base[key];
    if (typeof value === "number" && typeof roomValue === "number" && typeof from === "number") {
      out[key] = compose(key, roomValue, from, value);
    } else {
      out[key] = value;
    }
  }

  return { ...out, ...LOOK_TWEAKS[`${backdrop}:${look}`] } as P;
}

/** The room's change from upstream's default and the preset's, both applied. */
function compose(key: string, room: number, from: number, to: number): number {
  if (isAngular(key) || from === 0) return round(room + (to - from));
  const scaled = (room * to) / from;
  // A count stays a count: six bolts, not 5.4.
  return Number.isInteger(room) && Number.isInteger(from) && Number.isInteger(to)
    ? Math.max(1, Math.round(scaled))
    : round(scaled);
}

/** Trims float noise (0.30000000000000004) so a prop reads as it was meant. */
const round = (n: number) => Math.round(n * 1e6) / 1e6;
