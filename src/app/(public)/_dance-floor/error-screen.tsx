"use client";

import { useEffect } from "react";
import { RotateCw } from "lucide-react";
import { danceDisplay } from "./font";
import { MirrorBall } from "./mirror-ball";
import "./dance-floor.css";

/**
 * What the dance floor shows if the page itself fails, in the room's own
 * colours. Without it the nearest boundary is the invitation's paper, or
 * Next's white default - a torch in a guest's face in a dark marquee,
 * over what is nearly always a blip in the venue's wifi. So it says that,
 * keeps the night, and offers the one thing that usually fixes it.
 *
 * Taps that fail to reach the server never get here: `Floor` catches
 * those and says so in a toast. This is for the page failing to render.
 */
export function DanceFloorError({ error, retry }: { error: Error & { digest?: string }; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className={`${danceDisplay.variable} dance flex min-h-dvh flex-col items-center justify-center px-6 text-center`}>
      <style>{"html,body{background-color:#000}"}</style>
      <MirrorBall coarse className="w-[min(40vw,9rem)]" />
      <h1 className="dance-display mt-8 text-[2.25rem] leading-none">The music cut out for a moment</h1>
      <p className="mt-3 max-w-[22rem] text-[1.0625rem] leading-snug text-(--moon-soft)">
        The floor did not load. It is usually the signal in here - try again in a moment.
      </p>
      <button
        type="button"
        onClick={() => retry()}
        className="dance-press mt-8 flex h-14 w-full max-w-[20rem] cursor-pointer items-center justify-center gap-2.5 rounded-full bg-(--champagne) text-[1.0625rem] font-bold text-(--on-champagne) hover:brightness-105"
      >
        <RotateCw size={20} strokeWidth={2.5} aria-hidden />
        Try again
      </button>
    </div>
  );
}
