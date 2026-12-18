import { readFile } from "node:fs/promises";

/**
 * Effects in djay, played by MIDI.
 *
 * djay's OSC only talks (see osc.mjs), so nothing can be sent to it that
 * way. It does listen to MIDI controllers, and any control on its screen
 * can be taught a MIDI message with MIDI Learn. So the bridge pretends
 * to be one: it opens a virtual MIDI source that djay lists among its
 * devices, and an effect is a note or a controller change on it that
 * djay has been taught to answer.
 *
 * Unlike a keystroke this needs nothing in front and moves no focus:
 * MIDI reaches djay whatever the laptop is showing, and lands at once.
 *
 * The port exists only while something holds it open, and djay keeps
 * what it learnt against the port's name, so the name must stay the same
 * from one night to the next. `fx.config.json` says which messages mean
 * which effect; nothing here knows what djay does with them.
 */

export const DEFAULT_PORT = "DJ Bridge";
/** How long a note is held when the config does not say: one press of a button. */
export const DEFAULT_HOLD_MS = 100;
/** The longest a note may be held, so a typo cannot leave an effect on all night. */
export const MAX_HOLD_MS = 60_000;
/**
 * An effect's name: lower case, digits and single dashes. The planner
 * shows one as a button ("echo-out" reads "Echo out") and refuses any
 * other shape, so the config does too (`isEffectName` in the app's
 * src/lib/dj-effects.ts is the other copy of this rule).
 */
export const EFFECT_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
export const MAX_EFFECT_NAME = 32;

const NOTE_ON = 0x90;
const NOTE_OFF = 0x80;
const CONTROL_CHANGE = 0xb0;

function midiNumber(value, what, name) {
  if (!Number.isInteger(value) || value < 0 || value > 127) {
    throw new Error(`fx "${name}": ${what} must be a whole number from 0 to 127`);
  }
  return value;
}

/**
 * One effect from the config, checked. `{ note }` is a button: pressed
 * and let go after `holdMs`, so a toggle in djay flips once and a
 * momentary one (echo out, a brake) runs for as long as it is held.
 * `{ cc, value }` sets a knob or fader to one place.
 */
export function parseEffect(name, entry, defaultChannel = 1) {
  if (name.length > MAX_EFFECT_NAME || !EFFECT_NAME.test(name)) {
    throw new Error(`fx "${name}": a name is lower case, digits and dashes, as in "echo-out"`);
  }
  if (entry === null || typeof entry !== "object") throw new Error(`fx "${name}" must be an object`);
  const channel = entry.channel ?? defaultChannel;
  if (!Number.isInteger(channel) || channel < 1 || channel > 16) {
    throw new Error(`fx "${name}": channel must be from 1 to 16`);
  }
  const hasNote = entry.note !== undefined;
  const hasCc = entry.cc !== undefined;
  if (hasNote === hasCc) throw new Error(`fx "${name}" needs exactly one of "note" or "cc"`);

  if (hasNote) {
    if (entry.value !== undefined) throw new Error(`fx "${name}": "value" goes with "cc", not "note"`);
    const holdMs = entry.holdMs ?? DEFAULT_HOLD_MS;
    if (!Number.isFinite(holdMs) || holdMs < 0 || holdMs > MAX_HOLD_MS) {
      throw new Error(`fx "${name}": holdMs must be from 0 to ${MAX_HOLD_MS}`);
    }
    return {
      name,
      channel,
      kind: "note",
      note: midiNumber(entry.note, "note", name),
      velocity: midiNumber(entry.velocity ?? 127, "velocity", name),
      holdMs,
    };
  }
  if (entry.holdMs !== undefined) throw new Error(`fx "${name}": "holdMs" goes with "note", not "cc"`);
  return {
    name,
    channel,
    kind: "cc",
    cc: midiNumber(entry.cc, "cc", name),
    value: midiNumber(entry.value ?? 127, "value", name),
  };
}

/**
 * The whole config, checked: `{ port, channel, fx: { name: entry } }`.
 * Two effects sending the same message would both fire whichever was
 * asked for, so that is refused here rather than found at the venue.
 */
export function parseFxConfig(config) {
  if (config === null || typeof config !== "object") throw new Error("fx config must be an object");
  const port = config.port ?? DEFAULT_PORT;
  if (typeof port !== "string" || port.trim() === "") throw new Error(`fx config: "port" must be a name`);
  const fx = config.fx ?? {};
  if (fx === null || typeof fx !== "object" || Array.isArray(fx)) {
    throw new Error(`fx config: "fx" must map names to effects`);
  }
  const effects = new Map();
  const claimed = new Map();
  for (const [name, entry] of Object.entries(fx)) {
    const effect = parseEffect(name, entry, config.channel ?? 1);
    const address = `${effect.kind} ${effect.channel}/${effect.kind === "note" ? effect.note : effect.cc}`;
    // A knob set to two places is two effects on one control, which is fine.
    const key = effect.kind === "cc" ? `${address}=${effect.value}` : address;
    if (claimed.has(key)) throw new Error(`fx "${name}" sends the same message as "${claimed.get(key)}"`);
    claimed.set(key, name);
    effects.set(name, effect);
  }
  return { port, effects };
}

/**
 * The MIDI an effect sends, in order, each with how long to wait before
 * it. Pure, so the bytes are tested without a port.
 */
export function effectMessages(effect) {
  const ch = effect.channel - 1;
  if (effect.kind === "cc") return [{ afterMs: 0, bytes: [CONTROL_CHANGE | ch, effect.cc, effect.value] }];
  return [
    { afterMs: 0, bytes: [NOTE_ON | ch, effect.note, effect.velocity] },
    { afterMs: effect.holdMs, bytes: [NOTE_OFF | ch, effect.note, 0] },
  ];
}

export async function loadFxConfig(path) {
  return parseFxConfig(JSON.parse(await readFile(path, "utf8")));
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Opens the virtual source and returns `{ play(name), close() }`. Throws
 * if the MIDI library cannot load (it is native, and macOS-only here),
 * so the caller decides whether effects are worth stopping for.
 *
 * Every note that has been pressed is let go on close, so quitting
 * mid-hold cannot leave djay with a button down.
 */
export async function openFxPort({ port, effects }, { log = () => {} } = {}) {
  const { default: midi } = await import("@julusian/midi");
  const output = new midi.Output();
  output.openVirtualPort(port);
  const held = new Map();

  async function play(name) {
    const effect = effects.get(name);
    if (!effect) throw new Error(`no effect called "${name}" in the fx config`);
    for (const { afterMs, bytes } of effectMessages(effect)) {
      if (afterMs > 0) await sleep(afterMs);
      const key = `${bytes[0] & 0x0f}/${bytes[1]}`;
      if ((bytes[0] & 0xf0) === NOTE_ON) held.set(key, bytes);
      if ((bytes[0] & 0xf0) === NOTE_OFF) {
        // Already let go by close(): sending it now would go to a closed port.
        if (!held.has(key)) return;
        held.delete(key);
      }
      output.sendMessage(bytes);
    }
  }

  function close() {
    for (const [key, bytes] of held) {
      output.sendMessage([NOTE_OFF | (bytes[0] & 0x0f), bytes[1], 0]);
      held.delete(key);
    }
    output.closePort();
  }

  log(`MIDI: "${port}" is open with ${effects.size} effect${effects.size === 1 ? "" : "s"}`);
  return { play, close };
}
