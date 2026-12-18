import assert from "node:assert/strict";
import { test } from "node:test";
import { corsHeaders, serveScreen, sseEvent } from "./screen.mjs";

test("frames go out as server-sent events", () => {
  assert.equal(sseEvent({ a: 1 }), 'data: {"a":1}\n\n');
});

test("only the app's own origin may read the stream", () => {
  assert.equal(corsHeaders("https://wedding.example")["Access-Control-Allow-Origin"], "https://wedding.example");
});

test("the feed streams frames to a reader, on loopback, and answers nothing else", async () => {
  let n = 0;
  const screen = await serveScreen({
    port: 0,
    origin: "http://localhost:3000",
    log: () => {},
    frame: () => ({ n: ++n }),
  });
  try {
    const base = `http://127.0.0.1:${screen.port}`;
    const missing = await fetch(`${base}/elsewhere`);
    assert.equal(missing.status, 404);
    await missing.text();

    const controller = new AbortController();
    const response = await fetch(`${base}/decks`, { signal: controller.signal });
    assert.equal(response.headers.get("content-type"), "text/event-stream");
    assert.equal(response.headers.get("access-control-allow-origin"), "http://localhost:3000");
    const reader = response.body.getReader();
    let text = "";
    while ((text.match(/^data: /gm) ?? []).length < 2) {
      const { value } = await reader.read();
      text += new TextDecoder().decode(value);
    }
    controller.abort();
    assert.match(text, /^retry: 1000\n\n/);
    const frames = [...text.matchAll(/^data: (.*)$/gm)].map((m) => JSON.parse(m[1]));
    assert.ok(frames[1].n > frames[0].n, "each tick is a fresh frame");
  } finally {
    screen.stop();
  }
});
