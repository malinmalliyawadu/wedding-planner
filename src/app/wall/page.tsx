import type { Metadata } from "next";
import { requireAdmin } from "@/lib/auth/session";
import { getSettings } from "@/lib/queries";
import { getWallPhotos } from "@/lib/wall-photos";
import { danceQrSvg } from "./dance-qr";
import { WallView } from "./wall-view";

/*
 * Deliberately outside the admin group: a projector wants the picture
 * and nothing else, so this page gets no sidebar. It is still private,
 * because only `/` and `/i` are public - the laptop driving the marquee
 * screen signs in once and the session outlasts the night.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "The wall",
  robots: { index: false, follow: false },
};

export default async function WallPage() {
  await requireAdmin();

  // Before the first photograph the wall has the room's attention and
  // nothing to show, so it shows the way onto the dance floor.
  const [rows, settings, danceQr] = await Promise.all([
    getWallPhotos(),
    getSettings(),
    danceQrSvg(),
  ]);

  return (
    <WallView
      photos={rows}
      couple={{ a: settings.partnerAName, b: settings.partnerBName }}
      danceQr={danceQr}
    />
  );
}
