import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { DEFAULT_HOLD_MS, DEFAULT_PORT, effectMessages, parseEffect, parseFxConfig } from "./midi.mjs";

test("a note is a press and a let-go, on the channel asked for", () => {
  const effect = parseEffect("echo", { note: 36, channel: 3, holdMs: 4000 });
  assert.deepEqual(effectMessages(effect), [
    { afterMs: 0, bytes: [0x92, 36, 127] },
    { afterMs: 4000, bytes: [0x82, 36, 0] },
  ]);
});

test("a note with nothing else is one quick press on channel 1", () => {
  const effect = parseEffect("fx", { note: 40 });
  assert.equal(effect.channel, 1);
  assert.equal(effect.holdMs, DEFAULT_HOLD_MS);
  assert.deepEqual(effectMessages(effect)[0].bytes, [0x90, 40, 127]);
});

test("a cc sets a control to one value", () => {
  const effect = parseEffect("wet", { cc: 20, value: 64, channel: 16 });
  assert.deepEqual(effectMessages(effect), [{ afterMs: 0, bytes: [0xbf, 20, 64] }]);
});

test("the config's channel is the default for every effect", () => {
  const { effects } = parseFxConfig({ channel: 2, fx: { a: { note: 1 }, b: { note: 2, channel: 5 } } });
  assert.equal(effects.get("a").channel, 2);
  assert.equal(effects.get("b").channel, 5);
});

test("a bad effect is refused when the config is read, not at the venue", () => {
  const bad = [
    [{}, /exactly one of "note" or "cc"/],
    [{ note: 1, cc: 2 }, /exactly one of "note" or "cc"/],
    [{ note: 128 }, /note must be/],
    [{ note: 1.5 }, /note must be/],
    [{ note: 1, channel: 0 }, /channel must be/],
    [{ note: 1, channel: 17 }, /channel must be/],
    [{ note: 1, holdMs: -1 }, /holdMs/],
    [{ note: 1, holdMs: 3_600_000 }, /holdMs/],
    [{ note: 1, value: 3 }, /"value" goes with "cc"/],
    [{ cc: 1, holdMs: 3 }, /"holdMs" goes with "note"/],
    [{ cc: 1, value: -1 }, /value must be/],
    [null, /must be an object/],
  ];
  for (const [entry, message] of bad) {
    assert.throws(() => parseEffect("x", entry), message, JSON.stringify(entry));
  }
});

test("a name the planner could not show is refused", () => {
  for (const name of ["Alarm", "air horn", "echo--out", "-x", "a".repeat(33)]) {
    assert.throws(() => parseEffect(name, { note: 1 }), /lower case, digits and dashes/, name);
  }
  parseEffect("echo-out", { note: 1 });
});

test("two effects sending the same message are refused", () => {
  assert.throws(
    () => parseFxConfig({ fx: { a: { note: 36 }, b: { note: 36, holdMs: 900 } } }),
    /"b" sends the same message as "a"/,
  );
  // The same note on another channel is another message.
  parseFxConfig({ fx: { a: { note: 36 }, b: { note: 36, channel: 2 } } });
  // One knob set to two places is two effects on one control.
  parseFxConfig({ fx: { low: { cc: 20, value: 0 }, high: { cc: 20, value: 127 } } });
});

test("the port keeps its name unless told otherwise", () => {
  assert.equal(parseFxConfig({}).port, DEFAULT_PORT);
  assert.equal(parseFxConfig({ port: "Booth" }).port, "Booth");
  assert.throws(() => parseFxConfig({ port: " " }), /"port"/);
  assert.throws(() => parseFxConfig({ fx: [] }), /"fx" must map/);
});

test("the checked-in fx.config.json reads", () => {
  const config = parseFxConfig(JSON.parse(readFileSync(new URL("./fx.config.json", import.meta.url), "utf8")));
  assert.ok(config.effects.size > 0);
});
