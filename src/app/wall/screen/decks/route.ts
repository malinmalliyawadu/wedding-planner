import { requireAdmin } from "@/lib/auth/session";
import { getFloor } from "@/lib/dj-floor";
import { parseAutoExcluded, parseBackdropChoice } from "@/lib/dj-backdrops";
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
 * It also says which build is answering (`isNewDeploy` in
 * `dj-screen.ts`), so a screen left open across a deploy reloads itself.
 *
 * And it carries what the couple set for the screen in the planner -
 * the background and what Auto may choose from (`dj-backdrops.ts`), the sound delay, the beat test and
 * the two dials for how the backdrop moves (`parseScreenSettings` in
 * `dj-screen.ts`) - so a change there reaches
 * the projector at the next question without a stream of its own.
 *
 * Guarded here rather than by a layout, because a route handler renders
 * none. What is on the decks is no secret in a room that can hear it,
 * but the planner's door is the only one this belongs behind.
 */
export async function GET() {
  await requireAdmin();
  // The screen takes the clock's stamp to be halfway along the round
  // trip, so this query moves its reading by half the query's time: a
  // millisecond or so, well inside what keeping the words in time needs.
  const floor = await getFloor();
  return Response.json(
    {
      ...readRelay(screenRelay(), Date.now()),
      backdrop: parseBackdropChoice(floor.screenBackdrop),
      autoExcluded: parseAutoExcluded(floor.screenAutoExcluded),
      delayMs: floor.screenDelayMs,
      beatTest: floor.screenBeatTest,
      beatPercent: floor.screenBeatPercent,
      dropPercent: floor.screenDropPercent,
      build: process.env.NEXT_DEPLOYMENT_ID || null,
    },
    { headers: { "Cache-Control": "no-store" } },
  );
}
