import { requireAdmin } from "@/lib/auth/session";
import { readRelay, screenRelay } from "@/lib/dj-screen-relay";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * The app's clock for the lyrics screen, so it can tell how far its own
 * clock is from this one, and with it the newest frame the bridge sent
 * (`dj-screen-relay.ts`) and when it was true. Asked every couple of
 * seconds; frames themselves arrive down `./live` as they land, and the
 * one here only keeps the words going if that stream cannot get through.
 *
 * Guarded here rather than by a layout, because a route handler renders
 * none. What is on the decks is no secret in a room that can hear it,
 * but the planner's door is the only one this belongs behind.
 */
export async function GET() {
  await requireAdmin();
  return Response.json(readRelay(screenRelay(), Date.now()), { headers: { "Cache-Control": "no-store" } });
}
