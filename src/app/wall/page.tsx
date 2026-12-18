import { desc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import QRCode from "qrcode";
import { db } from "@/db";
import { photos } from "@/db/schema";
import { requireAdmin } from "@/lib/auth/session";
import { danceShareUrl, getFloor } from "@/lib/dj-floor";
import { floorIsOpen } from "@/lib/dj-queue";
import { getSettings } from "@/lib/queries";
import { requestOrigin } from "@/lib/request-origin";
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

  const [rows, settings, floor] = await Promise.all([
    db
      .select({
        id: photos.id,
        caption: photos.caption,
        uploaderName: photos.uploaderName,
      })
      .from(photos)
      .where(eq(photos.hidden, false))
      .orderBy(desc(photos.createdAt), desc(photos.id))
      .limit(120),
    getSettings(),
    getFloor(),
  ]);

  // Before the first photograph the wall has the room's attention and
  // nothing to show, so it shows the way onto the dance floor - but only
  // while the venue's code actually opens it.
  const danceQr =
    floor.shareCode !== null && floorIsOpen(floor.access, "venue")
      ? await QRCode.toString(danceShareUrl(await requestOrigin(), floor.shareCode), {
          type: "svg",
          margin: 1,
          errorCorrectionLevel: "M",
          color: { dark: "#17121fff", light: "#fbf4eaff" },
        })
      : null;

  return (
    <WallView
      photos={rows}
      couple={{ a: settings.partnerAName, b: settings.partnerBName }}
      danceQr={danceQr}
    />
  );
}
