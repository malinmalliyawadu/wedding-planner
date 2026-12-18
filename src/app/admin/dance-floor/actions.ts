"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { requireAdmin } from "@/lib/auth/session";
import {
  addCoupleSong,
  dropVotedDown,
  importReplyCardSongs,
  markOnAir,
  removeOrSkip,
  replaceShareCode,
  requestEffect,
  updateFloor,
} from "@/lib/dj-floor";
import { isEffectName } from "@/lib/dj-effects";
import {
  BACKDROPS,
  LOOK_REFS,
  leavesAutoNothing,
  parseAutoExcluded,
  parseBackdropChoice,
  type AutoExclusion,
  type BackdropChoice,
} from "@/lib/dj-backdrops";
import { FLOOR_ACCESS, type FloorAccess } from "@/lib/dj-queue";
import { MOVEMENT_MAX_PERCENT, SOUND_DELAY_MAX_MS, SOUND_DELAY_MIN_MS } from "@/lib/dj-screen";
import { cleanSongText } from "@/lib/songs";

/**
 * The couple's hands on the dance floor. The guests vote; these overrule.
 */

function done(): ActionResult {
  revalidatePath("/admin/dance-floor");
  return { status: "success" };
}

export async function setFloorAccess(access: FloorAccess): Promise<ActionResult> {
  await requireAdmin();

  if (!FLOOR_ACCESS.includes(access)) return { status: "error", message: "Unknown setting." };
  await updateFloor({ access });
  return done();
}

/**
 * The lyrics screen's background - Auto, a backdrop in all its looks, or
 * one look - which the screen picks up within a couple of seconds.
 */
export async function setScreenBackdrop(backdrop: BackdropChoice): Promise<ActionResult> {
  await requireAdmin();

  if (parseBackdropChoice(backdrop) !== backdrop) return { status: "error", message: "Unknown background." };
  await updateFloor({ screenBackdrop: backdrop });
  return done();
}

const excludedSchema = z.array(z.string()).max(BACKDROPS.length + LOOK_REFS.length);

/**
 * The backdrops and looks Auto never picks, as a whole list - so two
 * quick taps in the planner each say where they want things to end up
 * rather than toggling against a list the other has already changed.
 */
export async function setAutoExcluded(excluded: AutoExclusion[]): Promise<ActionResult> {
  await requireAdmin();

  const parsed = excludedSchema.safeParse(excluded);
  if (!parsed.success) return { status: "error", message: "Unknown backdrops." };
  // In `LOOK_REFS` order, without repeats or anything unknown, whatever order the taps came in.
  const list = parseAutoExcluded(parsed.data);
  if (leavesAutoNothing(list)) return { status: "error", message: "Auto needs at least one look to choose from." };
  await updateFloor({ screenAutoExcluded: list });
  return done();
}

const delaySchema = z.number().int().min(SOUND_DELAY_MIN_MS).max(SOUND_DELAY_MAX_MS);

/** How much later the room hears the music than djay plays it; the screen follows within half a second while the beat test is up. */
export async function setSoundDelay(delayMs: number): Promise<ActionResult> {
  await requireAdmin();

  const parsed = delaySchema.safeParse(delayMs);
  if (!parsed.success) {
    return { status: "error", message: `Between ${SOUND_DELAY_MIN_MS} and ${SOUND_DELAY_MAX_MS} ms.` };
  }
  await updateFloor({ screenDelayMs: parsed.data });
  return done();
}

const movementSchema = z.object({
  dial: z.enum(["beat", "drop"]),
  percent: z.number().int().min(0).max(MOVEMENT_MAX_PERCENT),
});

/**
 * One of the two dials for how the lyrics screen's backdrop moves - the
 * push on each beat, or the hold and surge of a drop - as a percentage
 * of how it was built. The screen picks it up within a couple of seconds.
 */
export async function setScreenMovement(dial: "beat" | "drop", percent: number): Promise<ActionResult> {
  await requireAdmin();

  const parsed = movementSchema.safeParse({ dial, percent });
  if (!parsed.success) return { status: "error", message: `Between 0 and ${MOVEMENT_MAX_PERCENT}%.` };
  await updateFloor(
    parsed.data.dial === "beat" ? { screenBeatPercent: parsed.data.percent } : { screenDropPercent: parsed.data.percent },
  );
  return done();
}

/** The lyrics screen's beat test, on or off. */
export async function setBeatTest(on: boolean): Promise<ActionResult> {
  await requireAdmin();

  if (typeof on !== "boolean") return { status: "error", message: "On or off." };
  await updateFloor({ screenBeatTest: on });
  return done();
}

const thresholdSchema = z.object({
  skipVotesNeeded: z.coerce.number().int().min(1, "At least one vote").max(500),
});

export async function setSkipVotesNeeded(
  _prev: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  await requireAdmin();

  const parsed = thresholdSchema.safeParse({ skipVotesNeeded: formData.get("skipVotesNeeded") });
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0].message };
  await updateFloor({ skipVotesNeeded: parsed.data.skipVotesNeeded });
  // The same number takes a waiting song off the list, so lowering it can
  // tip songs off that nobody is voting on any more.
  await dropVotedDown();
  return done();
}

/** Skip it if it is on, take it off the list if it is not. */
export async function skipOrRemove(itemId: number): Promise<ActionResult> {
  await requireAdmin();

  await removeOrSkip(itemId);
  return done();
}

export async function setOnAir(itemId: number | null): Promise<ActionResult> {
  await requireAdmin();

  await markOnAir(itemId);
  return done();
}

const songSchema = z.object({
  title: z.string().transform(cleanSongText).pipe(z.string().min(1, "Which song?")),
  artist: z
    .string()
    .transform(cleanSongText)
    .transform((value) => value || null),
});

export async function addSong(_prev: ActionResult, formData: FormData): Promise<ActionResult> {
  await requireAdmin();

  const parsed = songSchema.safeParse({
    title: formData.get("title") ?? "",
    artist: formData.get("artist") ?? "",
  });
  if (!parsed.success) return { status: "error", message: parsed.error.issues[0].message };
  const outcome = await addCoupleSong(parsed.data);
  if (outcome === "already_queued") {
    return { status: "error", message: "That one is already on the list." };
  }
  return done();
}

export async function importFromReplyCards(): Promise<ActionResult> {
  await requireAdmin();

  await importReplyCardSongs();
  return done();
}

/** Make the venue's QR code, or a new one that retires the old. */
export async function newShareCode(): Promise<ActionResult> {
  await requireAdmin();

  await replaceShareCode();
  return done();
}

/** Play one of djay's effects, through the bridge's next poll. */
export async function fireEffect(name: string): Promise<ActionResult> {
  await requireAdmin();

  if (!isEffectName(name) || (await requestEffect(name)) === "unknown") {
    return { status: "error", message: "The laptop does not have that effect any more." };
  }
  return done();
}
