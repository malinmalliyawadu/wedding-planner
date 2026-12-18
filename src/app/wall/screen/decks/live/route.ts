import { cookies } from "next/headers";
import { findSession, requireAdmin, SESSION_COOKIE } from "@/lib/auth/session";
import { listenRelay, screenRelay } from "@/lib/dj-screen-relay";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** A comment line now and then, so nothing between here and the screen takes a quiet stream for a dead one. */
const HEARTBEAT_MS = 15_000;
/**
 * How often the session is looked up again. A stream is one request that
 * can stay open all night, and "sign out everywhere" or removing a
 * passkey should still reach a screen holding one - within a minute, not
 * at the end of the evening.
 */
const SESSION_CHECK_MS = 60_000;
/** How soon the browser tries again after the stream drops. */
const RETRY_MS = 1000;
/**
 * Bytes of padding at the start. Some browsers and proxies hold the first
 * kilobyte of a response before handing any of it on, which would sit on
 * the first frame; a comment line is ignored by EventSource.
 */
const PADDING = `:${" ".repeat(2048)}\n\n`;

/**
 * djay's decks for the lyrics screen, pushed as they land: every frame the
 * bridge sends (`dj-screen-relay.ts`) goes straight on to each screen
 * holding this open, as a server-sent event. The screen measures how far
 * its clock is from the app's with `/wall/screen/decks` and runs each
 * frame on from its stamp, so this only has to be prompt, not punctual.
 *
 * Guarded here rather than by a layout, because a route handler renders
 * none, and the session is looked up again while the stream is open.
 */
export async function GET(request: Request) {
  await requireAdmin();
  const token = (await cookies()).get(SESSION_COOKIE)?.value;

  const encoder = new TextEncoder();
  let stop = () => {};
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let open = true;
      const send = (chunk: string) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(chunk));
        } catch {
          stop();
        }
      };
      send(`${PADDING}retry: ${RETRY_MS}\n\n`);
      const unlisten = listenRelay(
        screenRelay(),
        (answer) => send(`data: ${JSON.stringify(answer)}\n\n`),
        Date.now(),
      );
      const heartbeat = setInterval(() => send(": still here\n\n"), HEARTBEAT_MS);
      const sessionCheck = setInterval(() => {
        findSession(token)
          .then((session) => {
            if (session === null) stop();
          })
          // A database blip is not a sign-out; the next check decides.
          .catch(() => {});
      }, SESSION_CHECK_MS);
      stop = () => {
        if (!open) return;
        open = false;
        unlisten(Date.now());
        clearInterval(heartbeat);
        clearInterval(sessionCheck);
        try {
          controller.close();
        } catch {
          // Already closed by the other side.
        }
      };
      request.signal.addEventListener("abort", () => stop());
    },
    cancel() {
      stop();
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      // no-transform keeps Next's compression (and any proxy's) from
      // holding frames back to fill a gzip block.
      "Cache-Control": "no-cache, no-transform",
      "X-Accel-Buffering": "no",
    },
  });
}
