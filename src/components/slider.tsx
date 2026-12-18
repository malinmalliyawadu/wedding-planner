"use client";

import type { CSSProperties } from "react";

/**
 * Range input with a hairline track and a comfortable hit area. The
 * travelled part of the track is painted via the --fill custom property
 * so the control reads as a progress bar as well as a slider.
 *
 * `origin` is where the travelled part starts, for a value that can go
 * either way from it (a delay that can be negative): the track then
 * fills from the origin to the thumb, whichever side of it the thumb is.
 * Left out, it is `min`, and the track fills from the left as before.
 */
export function Slider({
  value,
  min = 0,
  max,
  origin,
  size = "md",
  tone = "ink",
  label,
  valueText,
  disabled,
  onChange,
  id,
}: {
  value: number;
  min?: number;
  max: number;
  origin?: number;
  size?: "md" | "sm";
  /**
   * Sage and rose are the two of you and mean nothing else anywhere in
   * the planner, so they are not slider colours: a count is ink or
   * brass, and a slider whose position means solvent or short wears
   * fern or madder.
   */
  tone?: "ink" | "brass" | "fern" | "madder";
  /** Used as aria-label when the control has no visible <label>. */
  label?: string;
  /** What a screen reader should read instead of the raw number. */
  valueText?: string;
  disabled?: boolean;
  onChange: (value: number) => void;
  id?: string;
}) {
  const span = max - min;
  const at = (v: number) => (span === 0 ? 0 : ((v - min) / span) * 100);
  const start = at(Math.min(max, Math.max(min, origin ?? min)));
  const fillFrom = Math.min(start, at(value));
  const fill = Math.max(start, at(value));

  const tones: Record<string, string> = {
    ink: "var(--color-ink)",
    brass: "var(--color-brass)",
    fern: "var(--color-fern)",
    madder: "var(--color-madder)",
  };

  return (
    <input
      id={id}
      type="range"
      min={min}
      max={max}
      step={1}
      value={value}
      disabled={disabled}
      aria-label={label}
      aria-valuetext={valueText}
      onChange={(e) => onChange(Number(e.target.value))}
      className={`slider ${size === "sm" ? "slider-sm" : ""}`}
      style={
        {
          "--fill-from": `${fillFrom}%`,
          "--fill": `${fill}%`,
          "--thumb": tones[tone],
          "--track-fill": tones[tone],
        } as CSSProperties
      }
    />
  );
}
