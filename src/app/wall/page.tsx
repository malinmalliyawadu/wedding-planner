import { desc, eq } from "drizzle-orm";
import type { Metadata } from "next";
import { db } from "@/db";
import { photos } from "@/db/schema";
import { requireAdmin } from "@/lib/auth/session";
import { getSettings } from "@/lib/queries";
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
