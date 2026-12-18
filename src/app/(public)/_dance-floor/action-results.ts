import { z } from "zod";
import { SKIP_SHUT, describeRefusal } from "@/lib/dj-queue";
import type { SongRequestOutcome, VoteOutcome, WithdrawOutcome } from "@/lib/public/mutations";
import { MAX_SONG_TEXT, type SongRequest } from "@/lib/songs";

/**
 * What the dance floor's actions say back, shared by its two doors (the
 * invitation link and the venue's QR code) so a guest is told the same
 * thing whichever way they came in. Not a server action module itself:
 * the two `actions.ts` files are, and each resolves its own credential.
 */

/** `message` on success is something worth saying over the page's own. */
export type FloorActionResult = { ok: true; message?: string } | { ok: false; message: string };

export type FloorSongInput = { title: string; artist: string | null; externalId: string | null };

const songSchema = z.object({
  title: z.string().max(MAX_SONG_TEXT),
  artist: z.string().max(MAX_SONG_TEXT).nullable(),
  externalId: z.string().max(64).nullable(),
});

export function parseFloorSong(song: unknown): SongRequest | null {
  const parsed = songSchema.safeParse(song);
  return parsed.success ? parsed.data : null;
}

export function floorRequestResult(outcome: SongRequestOutcome): FloorActionResult {
  if (outcome.ok) return outcome;
  if (outcome.reason === "closed") return { ok: false, message: "Requests are closed at the moment." };
  if (outcome.reason === "empty") return { ok: false, message: "Which song?" };
  return { ok: false, message: describeRefusal(outcome.reason) };
}

/**
 * A vote on a song that has just moved on is not worth an error: the page
 * refreshes and the guest sees where it went. A vote that leaves a song at
 * 0 is worth a word: the row is marked to go at the next song, and the
 * guest should know that is what their thumb did.
 */
export function floorVoteResult(outcome: VoteOutcome): FloorActionResult {
  switch (outcome) {
    case "counted":
      return { ok: true };
    case "leaving":
      return { ok: true, message: "That is enough votes against - it comes off when the next song starts, unless it is voted back up." };
    case "stale":
      return { ok: false, message: "That song has moved on - the list is up to date now." };
    case "not_yet":
      return { ok: false, message: SKIP_SHUT };
  }
}

export function floorWithdrawResult(outcome: WithdrawOutcome): FloorActionResult {
  switch (outcome) {
    case "withdrawn":
      return { ok: true, message: "Taken off the list." };
    case "wanted":
      return { ok: false, message: "Someone else has voted for it now, so it stays on the list." };
    case "stale":
      return { ok: false, message: "That song has moved on - the list is up to date now." };
  }
}
