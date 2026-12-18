import QRCode from "qrcode";
import { danceShareUrl, getFloor } from "@/lib/dj-floor";
import { floorIsOpen } from "@/lib/dj-queue";
import { requestOrigin } from "@/lib/request-origin";

/**
 * The way onto the dance floor, as a QR code for a screen in the room:
 * SVG markup, in the night's colours, for the venue's code - or null
 * while the floor is shut to the venue or no code has been made, since a
 * code that opens nothing should not be on a wall. Shared by the photo
 * wall and the lyrics screen.
 */
export async function danceQrSvg(): Promise<string | null> {
  const floor = await getFloor();
  if (floor.shareCode === null || !floorIsOpen(floor.access, "venue")) return null;
  return QRCode.toString(danceShareUrl(await requestOrigin(), floor.shareCode), {
    type: "svg",
    margin: 1,
    errorCorrectionLevel: "M",
    color: { dark: "#17121fff", light: "#fbf4eaff" },
  });
}
