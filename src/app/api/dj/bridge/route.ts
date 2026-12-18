import { z } from "zod";
import {
  applyEvent,
  bridgeInstructions,
  isBridgeConfigured,
  recordBridgeEffects,
  recordOnAir,
  returnCues,
  verifyBridgeToken,
} from "@/lib/dj-floor";
import { MAX_EFFECTS, isEffectName } from "@/lib/dj-effects";
import { parseScreenFrame } from "@/lib/dj-screen";
import { relayFrame, screenRelay } from "@/lib/dj-screen-relay";
import { MAX_SONG_TEXT } from "@/lib/songs";

/** How much of the bridge's reason for a failed cue is kept. */
const MAX_NOTE = 500;

/**
 * The DJ laptop's line to the queue.
 *
 * A script on the Mac running djay Pro (`bridge/dj/`) polls this every
 * few seconds. `GET` answers what to do: load the next request onto
 * djay's idle deck, press Skip, or play an effect the couple pressed.
 * `POST` reports
 * what happened and answers with the next instructions, so a busy
 * moment costs one round trip rather than two.
 *
 * The bridge reports what it *sees* - the song on air - rather than what
 * it did, because the DJ can take over from the laptop at any moment and
 * the queue should follow the room (`planOnAir`).
 *
 * It also carries the lyrics screen's decks (`type: "screen"`), a few
 * times a second while a screen is watching. Those are answered with the
 * app's clock and whether anyone is watching, and nothing else: they
 * touch no table, and handing out instructions four times a second would
 * be a query apiece for nothing.
 *
 * Like the photo booth's drop, the proxy lets this through without a
 * session (`carriesOwnCredential`) and the bearer token is the lock.
 * Every answer is JSON: the only reader is a program.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const text = z.string().trim().min(1).max(MAX_SONG_TEXT);
const optionalText = z.string().trim().max(MAX_SONG_TEXT).nullable().optional();

const report = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("on_air"),
    song: z.object({ title: text, artist: optionalText }).nullable(),
  }),
  z.object({ type: z.literal("cued"), itemId: z.number().int().positive() }),
  z.object({
    type: z.literal("cue_failed"),
    itemId: z.number().int().positive(),
    // Cut down rather than refused: a refused report leaves the request
    // queued, and the bridge would try the same song again and again.
    note: z
      .string()
      .trim()
      .transform((note) => note.slice(0, MAX_NOTE))
      .nullable()
      .optional(),
  }),
  // Something else was loaded onto the idle deck over this request before
  // it played - Automix, or the DJ by hand. It goes back to the list and
  // is loaded again.
  z.object({ type: z.literal("cue_lost"), itemId: z.number().int().positive() }),
  // djay switched Automix off (the playlist ran out, or someone stopped
  // it): whatever was cued is not in djay any more and goes back to the
  // list.
  z.object({ type: z.literal("automix_stopped") }),
  // djay's decks for the lyrics screen (dj-screen-relay.ts), stamped in
  // the app's clock; null until the bridge has measured it.
  z.object({ type: z.literal("screen"), at: z.number().finite().nullable(), frame: z.unknown() }),
  // The effects djay was taught on this laptop (fx.config.json), sent
  // when the bridge starts and whenever it reconnects.
  z.object({
    type: z.literal("effects"),
    names: z
      .array(z.string().refine(isEffectName, "An effect's name is lower case, digits and dashes"))
      .max(MAX_EFFECTS),
  }),
]);

function json(status: number, body: unknown, headers: Record<string, string> = {}) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", ...headers },
  });
}

function refuse(request: Request): Response | null {
  if (!isBridgeConfigured()) {
    return json(503, { error: "The DJ bridge is not set up on this site: DJ_BRIDGE_TOKEN is unset" });
  }
  if (!verifyBridgeToken(request.headers.get("authorization"))) {
    return json(401, { error: "That is not the bridge's token" }, { "WWW-Authenticate": 'Bearer realm="dj bridge"' });
  }
  return null;
}

export async function GET(request: Request) {
  return refuse(request) ?? json(200, await bridgeInstructions());
}

export async function POST(request: Request) {
  const refusal = refuse(request);
  if (refusal) return refusal;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return json(400, { error: "Expected a JSON body" });
  }
  const parsed = report.safeParse(body);
  if (!parsed.success) {
    return json(400, { error: parsed.error.issues[0]?.message ?? "Bad report" });
  }

  const event = parsed.data;
  if (event.type === "screen") {
    const frame = parseScreenFrame(event.frame);
    if (!frame) return json(400, { error: "That is not a frame of djay's decks" });
    const now = Date.now();
    return json(200, { accepted: true, now, ...relayFrame(screenRelay(), frame, event.at, now) });
  }

  let accepted = true;
  if (event.type === "on_air") {
    await recordOnAir(
      event.song ? { title: event.song.title, artist: event.song.artist ?? null } : null,
    );
  } else if (event.type === "effects") {
    await recordBridgeEffects(event.names);
  } else if (event.type === "automix_stopped") {
    await returnCues();
  } else if (event.type === "cued") {
    accepted = await applyEvent(event.itemId, "cued");
  } else if (event.type === "cue_lost") {
    accepted = await applyEvent(event.itemId, "returned");
  } else {
    accepted = await applyEvent(event.itemId, "cue_failed", event.note ?? null);
  }

  // A report that no longer applies (the couple removed the song while
  // the bridge was typing) is not an error: say so and carry on.
  return json(200, { accepted, ...(await bridgeInstructions()) });
}
