import { requireAdmin } from "@/lib/auth/session";
import { getWallPhotos } from "@/lib/wall-photos";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * The wall's photographs, by id, for the lyrics screen's photo backdrop
 * (`dj-backdrops.ts`). Asked every twenty seconds, as the wall refreshes
 * itself, so a photograph taken on the dance floor joins the backdrop
 * at the next song, and one the couple hide leaves it at once.
 *
 * Guarded here rather than by a layout, because a route handler renders
 * none.
 */
export async function GET() {
  await requireAdmin();
  const photos = await getWallPhotos();
  return Response.json({ photos: photos.map((photo) => photo.id) }, { headers: { "Cache-Control": "no-store" } });
}
