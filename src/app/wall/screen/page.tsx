import type { Metadata, Viewport } from "next";
import { danceDisplay } from "@/app/(public)/_dance-floor/font";
import { requireAdmin } from "@/lib/auth/session";
import { parseAutoExcluded, parseBackdropChoice } from "@/lib/dj-backdrops";
import { getFloor } from "@/lib/dj-floor";
import { getSettings } from "@/lib/queries";
import { getWallPhotos } from "@/lib/wall-photos";
import { danceQrSvg } from "../dance-qr";
import { ScreenView } from "./screen-view";
import "@/app/(public)/_dance-floor/dance-floor.css";
import "./screen.css";

/*
 * The lyrics screen: the song on air, its words in time with it, and a
 * backdrop moving to the music - for the projector in the marquee.
 *
 * Opened on whatever drives the projector - never the DJ laptop, which
 * djay needs in front while Claude works it. The bridge on that laptop
 * sends djay's decks here a few times a second, each frame stamped with
 * when it was true, and the page asks for them back
 * (`dj-screen-relay.ts`); so any browser on any network will do. Private
 * like the wall, and outside the admin group for the same reason: a
 * projector wants the picture and nothing else.
 *
 * It wears the dance floor's night, not the wall's photographs: it is
 * the same room at the same hour. Behind the words is one of a handful
 * of React Bits backdrops in the room's colours (`dj-backdrops.ts`),
 * chosen in the planner or per song - the starfield among them, the same
 * stars the guests' phones show, and the one exception to the night: the
 * wall's photographs, drifting past in rows behind the words.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "The lyrics screen",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#000000", colorScheme: "dark" };

export default async function LyricsScreenPage() {
  await requireAdmin();
  const [settings, danceQr, floor, photos] = await Promise.all([
    getSettings(),
    danceQrSvg(),
    getFloor(),
    getWallPhotos(),
  ]);

  return (
    <div className={`${danceDisplay.variable} dance dj-screen`}>
      <style>{"html,body{background-color:#000}"}</style>
      <ScreenView
        couple={{ a: settings.partnerAName, b: settings.partnerBName }}
        danceQr={danceQr}
        backdrop={parseBackdropChoice(floor.screenBackdrop)}
        autoExcluded={parseAutoExcluded(floor.screenAutoExcluded)}
        album={photos.map((photo) => photo.id)}
      />
    </div>
  );
}
