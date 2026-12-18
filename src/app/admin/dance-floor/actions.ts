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
import { BACKDROP_CHOICES, type BackdropChoice } from "@/lib/dj-backdrops";
import { FLOOR_ACCESS, type FloorAccess } from "@/lib/dj-queue";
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

/** The lyrics screen's background, which the screen picks up within a couple of seconds. */
export async function setScreenBackdrop(backdrop: BackdropChoice): Promise<ActionResult> {
  await requireAdmin();

  if (!BACKDROP_CHOICES.includes(backdrop)) return { status: "error", message: "Unknown background." };
  await updateFloor({ screenBackdrop: backdrop });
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
