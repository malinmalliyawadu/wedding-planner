/**
 * Effects in djay, fired from the planner: the rules, with no database.
 *
 * The couple press a button on `/admin/dance-floor`; the bridge on the DJ
 * laptop collects the press on its next poll and plays it in djay over
 * MIDI (`bridge/dj/midi.mjs`). Which effects there are is not decided
 * here: the laptop reports the names in its `fx.config.json`, because an
 * effect only works once djay has been taught it on that laptop, and a
 * button for one it was not taught would do nothing on the night.
 */

/**
 * How long a press waits for the laptop. Past this it is dropped, never
 * played: an air horn ten seconds after the moment is worse than none,
 * and a laptop coming back from a dropped connection must not fire a
 * backlog into the room. The bridge polls every three seconds, so this
 * allows a couple of missed polls and no more.
 */
export const EFFECT_TTL_MS = 10 * 1000;

/** More buttons than this is not a panel anyone can use mid-dance. */
export const MAX_EFFECTS = 24;
export const MAX_EFFECT_NAME = 32;

/**
 * What an effect's name may be: lower case, digits and single dashes, as
 * in `echo-out`. The bridge's config refuses anything else, and so does
 * the API, so a name is always safe to show and to turn into a label.
 */
export const EFFECT_NAME = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export function isEffectName(value: unknown): value is string {
  return typeof value === "string" && value.length <= MAX_EFFECT_NAME && EFFECT_NAME.test(value);
}

/**
 * The laptop's list, as the planner keeps it: each name once, in the
 * laptop's order, so the buttons sit where the config put them.
 */
export function effectList(names: readonly string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const name of names) {
    if (!isEffectName(name) || seen.has(name)) continue;
    seen.add(name);
    out.push(name);
  }
  return out.slice(0, MAX_EFFECTS);
}

/** "echo-out" reads as "Echo out" on a button. */
export function effectLabel(name: string): string {
  const words = name.split("-").join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** Whether a press is still worth playing. */
export function isFresh(requestedAt: Date, now: Date): boolean {
  const age = now.getTime() - requestedAt.getTime();
  return age >= 0 && age < EFFECT_TTL_MS;
}

export type EffectPress = { name: string; requestedAt: Date; sentAt: Date | null };

/**
 * What happened to a press, for the planner: still waiting for the laptop,
 * collected by it, or dropped because the laptop never came for it.
 * "Sent" is as far as the app can see - the bridge does not report back
 * whether djay played it, any more than a MIDI controller would.
 */
export function pressState(press: EffectPress, now: Date): "waiting" | "sent" | "missed" {
  if (press.sentAt !== null) return "sent";
  return isFresh(press.requestedAt, now) ? "waiting" : "missed";
}
