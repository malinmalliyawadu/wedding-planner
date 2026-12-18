import type { Metadata, Viewport } from "next";
import { danceDisplay } from "@/app/(public)/_dance-floor/font";
import { requireAdmin } from "@/lib/auth/session";
import { getSettings } from "@/lib/queries";
import { danceQrSvg } from "../dance-qr";
import { ScreenView } from "./screen-view";
import "@/app/(public)/_dance-floor/dance-floor.css";
import "./screen.css";

/*
 * The lyrics screen: the song on air, its words in time with it, and the
 * starfield moving to the music - for the projector in the marquee.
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
 * the same room at the same hour, and the guests' phones in their hands
 * show the same stars.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "The lyrics screen",
  robots: { index: false, follow: false },
};

export const viewport: Viewport = { themeColor: "#000000", colorScheme: "dark" };

export default async function LyricsScreenPage() {
  await requireAdmin();
  const [settings, danceQr] = await Promise.all([getSettings(), danceQrSvg()]);

  return (
    <div className={`${danceDisplay.variable} dance dj-screen`}>
      <style>{"html,body{background-color:#000}"}</style>
      <ScreenView couple={{ a: settings.partnerAName, b: settings.partnerBName }} danceQr={danceQr} />
    </div>
  );
}
