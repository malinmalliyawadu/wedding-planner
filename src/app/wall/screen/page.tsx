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
 * Opened in Chrome on the DJ laptop itself, on its second display,
 * because that is where djay is: the page reads the decks straight from
 * the bridge over loopback (`bridge/dj/screen.mjs`), many times a
 * second, and only the words come from here. Private like the wall, and
 * outside the admin group for the same reason: a projector wants the
 * picture and nothing else.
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

/** The bridge's default (`DJ_SCREEN_PORT`). `?port=` follows a bridge told otherwise. */
const DEFAULT_PORT = 8787;

export default async function LyricsScreenPage({ searchParams }: PageProps<"/wall/screen">) {
  await requireAdmin();
  const { port: portParam } = await searchParams;
  const asked = Number(Array.isArray(portParam) ? portParam[0] : portParam);
  const port = Number.isInteger(asked) && asked >= 1024 && asked <= 65535 ? asked : DEFAULT_PORT;

  const [settings, danceQr] = await Promise.all([getSettings(), danceQrSvg()]);

  return (
    <div className={`${danceDisplay.variable} dance dj-screen`}>
      <style>{"html,body{background-color:#000}"}</style>
      <ScreenView couple={{ a: settings.partnerAName, b: settings.partnerBName }} danceQr={danceQr} port={port} />
    </div>
  );
}
