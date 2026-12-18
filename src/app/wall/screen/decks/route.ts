import { requireAdmin } from "@/lib/auth/session";
import { readRelay, screenRelay } from "@/lib/dj-screen-relay";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/**
 * djay's decks for the lyrics screen: the newest frame the bridge sent
 * (`dj-screen-relay.ts`), when it was true, and the app's clock now so
 * the screen can tell how far its own clock is from this one. Polled
 * twice a second.
 *
 * Guarded here rather than by a layout, because a route handler renders
 * none. What is on the decks is no secret in a room that can hear it,
 * but the planner's door is the only one this belongs behind.
 */
export async function GET() {
  await requireAdmin();
  return Response.json(readRelay(screenRelay(), Date.now()), { headers: { "Cache-Control": "no-store" } });
}
