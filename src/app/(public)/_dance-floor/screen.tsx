import type { Viewport } from "next";
import type { ComponentProps } from "react";
import { Floor } from "./floor";
import { danceDisplay } from "./font";
import "./dance-floor.css";

/**
 * The dance floor's page, whichever way the guest came in. Both routes
 * render this with their own credential bound into the actions; nothing
 * on screen differs between them except the way back to an invitation.
 */

/**
 * Black, not the page's night: the room fades to black at the top and
 * bottom (`--edge` in `dance-floor.css`), so the browser's bars, the
 * strip round the notch and the home indicator all meet it with no seam.
 */
export const danceViewport: Viewport = {
  themeColor: "#000000",
  colorScheme: "dark",
  viewportFit: "cover",
};

export function DanceFloorScreen(props: ComponentProps<typeof Floor>) {
  return (
    <div className={`${danceDisplay.variable} dance flex flex-col`}>
      {/*
       * The document behind the page is the invitation's paper; without
       * this, pulling past the top or bottom on a phone flashes ivory.
       * Black, to carry on from the room's faded edges.
       */}
      <style>{"html,body{background-color:#000}"}</style>
      <Floor {...props} />
    </div>
  );
}
