#!/usr/bin/env node
import { dirname, join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import { effectMessages, loadFxConfig, openFxPort } from "./midi.mjs";

/**
 * Tries djay's effects by hand, over the bridge's virtual MIDI port.
 *
 *   npm run fx                  list the effects in fx.config.json
 *   npm run fx -- learn <name>  send one effect every few seconds, for djay's MIDI Learn
 *   npm run fx -- <name> ...    play effects, one after another
 *   npm run fx -- live          hold the port open and play each name typed
 *
 * The port is made when this starts, and djay has to notice a new MIDI
 * device before it hears anything from it, so playing waits a moment
 * first (DJ_MIDI_SETTLE_MS). The bridge itself would hold the port open
 * all night and never pay that.
 */

const here = dirname(fileURLToPath(import.meta.url));
const SETTLE_MS = Number(process.env.DJ_MIDI_SETTLE_MS ?? 1500);
const LEARN_EVERY_MS = 3000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function describe(effect) {
  const what =
    effect.kind === "note"
      ? `note ${effect.note}, held ${effect.holdMs} ms`
      : `cc ${effect.cc} = ${effect.value}`;
  const bytes = effectMessages(effect)
    .map((m) => m.bytes.map((b) => b.toString(16).padStart(2, "0")).join(" "))
    .join(" / ");
  return `${effect.name.padEnd(16)} ch ${effect.channel}, ${what}  [${bytes}]`;
}

async function main() {
  const config = await loadFxConfig(process.env.DJ_FX_CONFIG ?? join(here, "fx.config.json"));
  const [first, ...rest] = process.argv.slice(2);

  if (!first) {
    console.log(`Port "${config.port}":`);
    for (const effect of config.effects.values()) console.log(`  ${describe(effect)}`);
    if (config.effects.size === 0) console.log("  (no effects yet)");
    return;
  }

  if (first === "live") return live(config);

  const names = first === "learn" ? rest : [first, ...rest];
  if (first === "learn" && names.length !== 1) throw new Error("learn takes one effect: npm run fx -- learn <name>");
  for (const name of names) {
    if (!config.effects.has(name)) throw new Error(`no effect called "${name}" (npm run fx lists them)`);
  }

  const port = await openFxPort(config, { log: console.log });
  const stop = () => {
    port.close();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  await sleep(SETTLE_MS);

  if (first === "learn") {
    const [name] = names;
    console.log(`Sending "${name}" every ${LEARN_EVERY_MS / 1000}s. In djay: Settings > MIDI, pick "${config.port}",`);
    console.log("MIDI Learn, then click the control this should drive. Ctrl-C when it is learnt.");
    for (;;) {
      await port.play(name);
      console.log(`  sent ${name}`);
      await sleep(LEARN_EVERY_MS);
    }
  }

  for (const name of names) {
    await port.play(name);
    console.log(`played ${name}`);
  }
  port.close();
}

/**
 * Holds the port open and plays each effect named on a line of input,
 * until the input ends. A rehearsal is this: the port stays the same
 * device to djay throughout, as it would under the bridge.
 */
async function live(config) {
  const port = await openFxPort(config, { log: console.log });
  const stop = () => {
    port.close();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  console.log(`Type an effect's name and Return to play it (${[...config.effects.keys()].join(", ")}). Ctrl-D to stop.`);
  const lines = createInterface({ input: process.stdin });
  for await (const line of lines) {
    const name = line.trim();
    if (name === "") continue;
    // Not awaited, so a long hold does not stop the next effect starting.
    port.play(name).then(
      () => console.log(`played ${name}`),
      (error) => console.log(error.message),
    );
  }
  port.close();
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
