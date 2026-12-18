import http from "node:http";

/**
 * The lyrics screen's feed: djay's decks, live, to a page on this Mac.
 *
 * The screen is the wedding app's `/wall/screen`, open in Chrome on the
 * DJ laptop's second display (the projector). Synced lyrics need to know
 * where the song is to a fraction of a second, which the bridge's poll
 * of the app every few seconds cannot carry and the venue's wifi should
 * not have to: so the page asks the bridge directly, over loopback, and
 * the app only supplies the lyrics themselves.
 *
 * One endpoint, `GET /decks`, a server-sent event stream of frames
 * (`osc.mjs`'s `screen()`, plus the song last reported to the app) about
 * twenty-five times a second. The page runs each frame on by the deck's
 * tempo until the next, so it draws smoothly at its own rate.
 *
 * Bound to 127.0.0.1 only, like the OSC listener: nothing on the venue's
 * wifi can read it. The page is served from the app's own origin, so the
 * stream answers that origin's cross-origin reads and nobody else's -
 * Chrome asks once whether the app may reach this device (Local Network
 * Access), and the answer is remembered.
 */

/** How often a frame goes out: about the rate djay itself reports at, halved. */
export const SCREEN_EVERY_MS = 40;
/** A client that has fallen this far behind (bytes unsent) is cut off rather than buffered for. */
const MAX_BACKLOG = 1 << 20;

/**
 * The response headers that let the app's page read the stream, and no
 * other page. Pure, for the tests.
 */
export function corsHeaders(origin) {
  return {
    "Access-Control-Allow-Origin": origin,
    Vary: "Origin",
    // Chrome's older Private Network Access preflight asked for this; the
    // permission prompt that replaced it ignores it. Harmless either way.
    "Access-Control-Allow-Private-Network": "true",
  };
}

/** One frame as a server-sent event. Pure, for the tests. */
export function sseEvent(frame) {
  return `data: ${JSON.stringify(frame)}\n\n`;
}

/**
 * Serves the feed on `port`. `frame()` is called once per tick while
 * anyone is listening. Resolves to `{ port, stop }`, or to null when the port
 * cannot be had - the bridge carries on without a screen, saying why.
 * Port 0 takes any free one, for the tests.
 */
export async function serveScreen({ port, origin, log, frame }) {
  const clients = new Set();
  const cors = corsHeaders(origin);

  const server = http.createServer((request, response) => {
    if (request.method === "OPTIONS") {
      response.writeHead(204, { ...cors, "Access-Control-Allow-Methods": "GET", "Access-Control-Max-Age": "600" });
      response.end();
      return;
    }
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
    if (request.method !== "GET" || path !== "/decks") {
      response.writeHead(404, { ...cors, "Content-Type": "text/plain" });
      response.end("The lyrics screen's feed is GET /decks\n");
      return;
    }
    response.writeHead(200, {
      ...cors,
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-store",
      Connection: "keep-alive",
    });
    // Reconnect quickly: the bridge restarting should cost the screen a
    // second, not the browser's default three.
    response.write("retry: 1000\n\n");
    clients.add(response);
    if (clients.size === 1) log("screen: a lyrics screen is watching");
    request.on("close", () => {
      clients.delete(response);
      if (clients.size === 0) log("screen: no lyrics screen watching");
    });
  });

  const ok = await new Promise((resolve) => {
    server.once("error", (error) => {
      log(`screen: cannot listen on port ${port} (${error.message}): carrying on without the lyrics screen`);
      resolve(false);
    });
    server.listen(port, "127.0.0.1", () => resolve(true));
  });
  if (!ok) return null;
  server.on("error", (error) => log(`screen: ${error.message}`));
  log(`screen: feeding the lyrics screen on http://127.0.0.1:${port}/decks`);

  const timer = setInterval(() => {
    if (clients.size === 0) return;
    const event = sseEvent(frame());
    for (const client of clients) {
      if (client.writableLength > MAX_BACKLOG) {
        client.destroy();
        clients.delete(client);
      } else {
        client.write(event);
      }
    }
  }, SCREEN_EVERY_MS);

  return {
    /** The port it is on: `port`, or the one the system chose for 0. */
    port: server.address().port,
    stop() {
      clearInterval(timer);
      for (const client of clients) client.destroy();
      server.close();
    },
  };
}
