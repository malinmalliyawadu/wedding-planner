import { and, desc, eq, gt, inArray, isNull, or } from "drizzle-orm";
import { db } from "@/db";
import { djEffects, djFloor, djQueueItems, djVotes, songRequests } from "@/db/schema";
import { verifyBearerToken } from "./bearer";
import { fillCoversLater } from "./dj-cover";
import { EFFECT_TTL_MS, effectList, type EffectPress } from "./dj-effects";
import { newInviteToken } from "./invite-token";
import {
  ACTIVE_STATUSES,
  SKIP_GAP_MS,
  FALLBACK_MEMORY_MS,
  canSkip,
  cueAfter,
  leavingAt,
  needsFallback,
  nextToCue,
  pickFallback,
  planOnAir,
  shouldSkip,
  staleCues,
  tally,
  transition,
  type OnAir,
  type QueueEvent,
  type QueueItem,
  type Vote,
} from "./dj-queue";
import { buildPlaylist, songKey } from "./songs";

/**
 * The dance floor's database half, for the planner and the DJ bridge.
 * The decisions are all in `dj-queue.ts`; this reads rows into its
 * shapes and writes back what it decided. Nothing in here may be
 * imported from `(public)` - guests go through `src/lib/public/`.
 */

export type FloorSettings = typeof djFloor.$inferSelect;
export type QueueRow = typeof djQueueItems.$inferSelect;

const DEFAULT_FLOOR: FloorSettings = {
  id: 1,
  access: "closed",
  skipVotesNeeded: 5,
  bridgeSeenAt: null,
  shareCode: null,
  bridgeEffects: [],
  screenBackdrop: "auto",
  screenAutoExcluded: [],
  screenDelayMs: 0,
  screenBeatTest: false,
  screenBeatPercent: 100,
  screenDropPercent: 100,
};

export async function getFloor(): Promise<FloorSettings> {
  const [row] = await db.select().from(djFloor).limit(1);
  return row ?? DEFAULT_FLOOR;
}

export async function updateFloor(
  values: Partial<
    Pick<
      FloorSettings,
      | "access"
      | "skipVotesNeeded"
      | "bridgeSeenAt"
      | "shareCode"
      | "bridgeEffects"
      | "screenBackdrop"
      | "screenAutoExcluded"
      | "screenDelayMs"
      | "screenBeatTest"
      | "screenBeatPercent"
      | "screenDropPercent"
    >
  >,
): Promise<void> {
  await db
    .insert(djFloor)
    .values({ id: 1, ...values })
    .onConflictDoUpdate({ target: djFloor.id, set: values });
}

/**
 * Make a new secret for the venue's QR code, retiring the old one: every
 * printed copy of it stops working at once. An invite token's shape and
 * strength, because it is the same kind of thing - a link that is the
 * credential.
 */
export async function replaceShareCode(): Promise<void> {
  await updateFloor({ shareCode: newInviteToken() });
}

/** The URL in the venue's QR code. `origin` carries no trailing slash. */
export function danceShareUrl(origin: string, code: string): string {
  return `${origin.replace(/\/+$/, "")}/i/dance/${code}`;
}

/**
 * Everything the queue logic needs: every active request, everything that
 * ended recently enough to matter (the skip gap, and the songs counted
 * by `staleCues`), and the votes on all of them.
 */
export async function loadQueue(now: Date = new Date()): Promise<{
  items: QueueRow[];
  votes: Vote[];
}> {
  const since = new Date(now.getTime() - SKIP_GAP_MS);
  const items = await db
    .select()
    .from(djQueueItems)
    .where(
      or(
        inArray(djQueueItems.status, [...ACTIVE_STATUSES]),
        gt(djQueueItems.endedAt, since),
      ),
    );
  const votes =
    items.length === 0
      ? []
      : await db
          .select({
            itemId: djVotes.itemId,
            householdId: djVotes.householdId,
            phoneKey: djVotes.phoneKey,
            kind: djVotes.kind,
          })
          .from(djVotes)
          .where(inArray(djVotes.itemId, items.map((item) => item.id)));
  return { items, votes };
}

/** The last few songs that finished, newest first, for the planner's history. */
export async function recentHistory(limit = 25): Promise<QueueRow[]> {
  return db
    .select()
    .from(djQueueItems)
    .where(inArray(djQueueItems.status, ["played", "skipped", "unavailable", "removed"]))
    .orderBy(desc(djQueueItems.endedAt), desc(djQueueItems.id))
    .limit(limit);
}

// ---------------------------------------------------------------------------
// Changes. Each one re-checks the transition against the row as it is now,
// so a late or repeated report changes nothing.

/** Apply one event to one request. False when it could not happen from there. */
export async function applyEvent(
  itemId: number,
  event: Exclude<QueueEvent, "started" | "ended">,
  note: string | null = null,
): Promise<boolean> {
  const [row] = await db
    .select({ status: djQueueItems.status })
    .from(djQueueItems)
    .where(eq(djQueueItems.id, itemId))
    .limit(1);
  if (!row) return false;
  const next = transition(row.status, event);
  if (next === null) return false;

  const now = new Date();
  await db
    .update(djQueueItems)
    .set({
      status: next,
      ...(next === "cued" ? { cuedAt: now, note: null } : {}),
      ...(event === "returned" ? { cuedAt: null } : {}),
      ...(next === "unavailable" ? { note } : {}),
      ...(next === "removed" || next === "unavailable" ? { endedAt: now } : {}),
    })
    .where(and(eq(djQueueItems.id, itemId), eq(djQueueItems.status, row.status)));
  return true;
}

/**
 * Record what is on air now. Ends what was playing, starts the request
 * that has come on, or adds the DJ's own choice to the list so that the
 * floor can vote to skip that too. A new song starting is also when the
 * songs the floor voted off come off the list (`leavingAt`): their fans had
 * the length of the last song to save them.
 */
export async function recordOnAir(seen: OnAir | null): Promise<void> {
  const [{ items, votes }, floor] = await Promise.all([loadQueue(), getFloor()]);
  const skipVotes = tally(votes, "skip");
  const votedOff = new Set(
    items
      .filter((item) => shouldSkip(item, skipVotes.get(item.id) ?? 0, floor.skipVotesNeeded))
      .map((item) => item.id),
  );
  const plan = planOnAir(items, seen, votedOff);
  const gone = leavingAt(plan, items, votes, floor.skipVotesNeeded);
  const now = new Date();

  const created = await db.transaction(async (tx) => {
    for (const ended of plan.end) {
      await tx
        .update(djQueueItems)
        .set({ status: ended.status, endedAt: now })
        .where(and(eq(djQueueItems.id, ended.id), eq(djQueueItems.status, "playing")));
    }
    if (plan.start !== null) {
      await tx
        .update(djQueueItems)
        .set({ status: "playing", startedAt: now })
        .where(eq(djQueueItems.id, plan.start));
    }
    if (gone.length > 0) {
      await tx
        .update(djQueueItems)
        .set({ status: transition("queued", "voted_down")!, endedAt: now })
        .where(and(inArray(djQueueItems.id, gone), eq(djQueueItems.status, "queued")));
    }
    if (plan.create === null) return [];
    return tx
      .insert(djQueueItems)
      .values({
        title: plan.create.title,
        artist: plan.create.artist,
        songKey: songKey(plan.create.title, plan.create.artist),
        householdId: null,
        status: "playing",
        startedAt: now,
      })
      // The same song cannot be active twice; if it somehow is, the
      // row that is already there stands for it.
      .onConflictDoNothing()
      .returning({ id: djQueueItems.id });
  });
  fillCoversLater(created.map((row) => row.id));
}

/** Whether djay holds the next request, so the song on air can be skipped (`canSkip`). */
export async function skipIsOpen(): Promise<boolean> {
  const cued = await db
    .select({ status: djQueueItems.status })
    .from(djQueueItems)
    .where(eq(djQueueItems.status, "cued"))
    .limit(1);
  return canSkip(cued);
}

/**
 * Skip it: now if it is on air, when it comes on if djay already has it,
 * or simply take it off the list if it is still the app's. A song on air
 * is refused as `nothing_next` until djay holds the request that follows
 * it (`canSkip`).
 */
export async function removeOrSkip(itemId: number): Promise<"done" | "nothing_next"> {
  const [row] = await db
    .select({ status: djQueueItems.status })
    .from(djQueueItems)
    .where(eq(djQueueItems.id, itemId))
    .limit(1);
  if (!row) return "done";
  if (row.status === "queued") {
    await applyEvent(itemId, "removed");
    return "done";
  }
  if (row.status === "playing" && !(await skipIsOpen())) return "nothing_next";
  if (row.status === "cued" || row.status === "playing") {
    await db
      .update(djQueueItems)
      .set({ skipRequested: true })
      .where(eq(djQueueItems.id, itemId));
  }
  return "done";
}

export async function addCoupleSong(song: {
  title: string;
  artist: string | null;
}): Promise<"added" | "already_queued"> {
  const rows = await db
    .insert(djQueueItems)
    .values({
      title: song.title,
      artist: song.artist,
      songKey: songKey(song.title, song.artist),
      householdId: null,
    })
    .onConflictDoNothing()
    .returning({ id: djQueueItems.id });
  fillCoversLater(rows.map((row) => row.id));
  return rows.length > 0 ? "added" : "already_queued";
}

/**
 * Put every song from the reply cards on the queue, each with a vote from
 * every household that asked for it - so the most-requested go first, as
 * they do on the playlist page. A song already on the list, or played in
 * the last little while, is left alone; pressing it twice adds nothing.
 * The per-household cap is a guard on guests, not on the couple, and does
 * not apply.
 */
export async function importReplyCardSongs(): Promise<number> {
  const requests = await db
    .select({
      householdId: songRequests.householdId,
      title: songRequests.title,
      artist: songRequests.artist,
    })
    .from(songRequests)
    .orderBy(songRequests.id);
  const { items } = await loadQueue();
  const taken = new Set(items.map((item) => item.songKey));

  const added: number[] = [];
  for (const entry of buildPlaylist(requests)) {
    const key = songKey(entry.title, entry.artist);
    if (taken.has(key)) continue;
    await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(djQueueItems)
        .values({
          title: entry.title,
          artist: entry.artist,
          songKey: key,
          householdId: entry.householdIds[0] ?? null,
        })
        .onConflictDoNothing()
        .returning({ id: djQueueItems.id });
      if (!row) return;
      added.push(row.id);
      await tx
        .insert(djVotes)
        .values(entry.householdIds.map((householdId) => ({ itemId: row.id, householdId, kind: "up" as const })))
        .onConflictDoNothing();
    });
  }
  fillCoversLater(added);
  return added.length;
}

/**
 * Say by hand what is on air: the planner's way round a bridge that cannot
 * read djay's decks. Exactly what the bridge's own report would do.
 */
export async function markOnAir(itemId: number | null): Promise<void> {
  if (itemId === null) {
    await recordOnAir(null);
    return;
  }
  const [row] = await db
    .select({ title: djQueueItems.title, artist: djQueueItems.artist })
    .from(djQueueItems)
    .where(eq(djQueueItems.id, itemId))
    .limit(1);
  if (row) await recordOnAir(row);
}

// ---------------------------------------------------------------------------
// The bridge.

export function isBridgeConfigured(): boolean {
  return (process.env.DJ_BRIDGE_TOKEN ?? "") !== "";
}

export function verifyBridgeToken(authorization: string | null): boolean {
  return verifyBearerToken(authorization, process.env.DJ_BRIDGE_TOKEN);
}

/** Polled every few seconds; much longer than this and the laptop has gone. */
const BRIDGE_FRESH_MS = 30 * 1000;

/** Whether the laptop is still checking in, and how long since it last did. */
export function bridgeHealth(
  floor: Pick<FloorSettings, "bridgeSeenAt">,
  now: Date = new Date(),
): { live: boolean; agoMs: number | null } {
  if (floor.bridgeSeenAt === null) return { live: false, agoMs: null };
  const agoMs = Math.max(0, now.getTime() - floor.bridgeSeenAt.getTime());
  return { live: agoMs < BRIDGE_FRESH_MS, agoMs };
}

export type BridgeSong = { id: number; title: string; artist: string | null };

/** Everything the bridge needs to know on each poll. */
export type BridgeInstructions = {
  /**
   * Add this request to the end of djay's Queue, then report `cued` or
   * `cue_failed`. `after` is the request djay already holds that it goes
   * behind (`cueAfter`), or null when djay holds none.
   */
  cue: (BridgeSong & { after: BridgeSong | null }) | null;
  /** Press Skip: this is on air, has been voted (or asked) off, and djay holds the next request. */
  skip: BridgeSong | null;
  /** What the app believes is on air, so the bridge can tell when it changed. */
  onAir: BridgeSong | null;
  /** Play these in djay now, in order: the couple pressed them since the last poll. */
  effects: { id: number; name: string }[];
};

const asSong = (row: QueueItem): BridgeSong => ({
  id: row.id,
  title: row.title,
  artist: row.artist,
});

/**
 * Work out what the bridge should do, and record that it asked - the
 * planner shows when the laptop was last heard from. A cue that has
 * evidently not landed is dropped first (`staleCues`), so the next
 * request is not held up behind it.
 */
export async function bridgeInstructions(): Promise<BridgeInstructions> {
  const now = new Date();
  await updateFloor({ bridgeSeenAt: now });

  let { items, votes } = await loadQueue(now);
  const stale = staleCues(items);
  if (stale.length > 0) {
    for (const id of stale) {
      await db
        .update(djQueueItems)
        .set({
          status: "unavailable",
          note: "djay was given this but two other songs have played since",
          endedAt: now,
        })
        .where(and(eq(djQueueItems.id, id), eq(djQueueItems.status, "cued")));
    }
    ({ items, votes } = await loadQueue(now));
  }

  const floor = await getFloor();
  if (needsFallback(items, votes, floor.skipVotesNeeded) && (await addFallback(now))) {
    ({ items, votes } = await loadQueue(now));
  }
  const skipVotes = tally(votes, "skip");
  const playing = items.find((item) => item.status === "playing") ?? null;
  const next = nextToCue(items, votes, floor.skipVotesNeeded);
  const after = next ? cueAfter(items) : null;

  return {
    effects: await collectEffects(now),
    cue: next ? { ...asSong(next), after: after ? asSong(after) : null } : null,
    // Held until djay holds the next request, even when the skip was asked
    // for before then - "Skip when on" on a request that came on with
    // nothing behind it.
    skip:
      playing && canSkip(items) && shouldSkip(playing, skipVotes.get(playing.id) ?? 0, floor.skipVotesNeeded)
        ? asSong(playing)
        : null,
    onAir: playing ? asSong(playing) : null,
  };
}

/**
 * The reply-card song the app would add next when nothing else is
 * waiting (`pickFallback`), or null once every one has been on tonight.
 */
export async function replyCardFallback(now: Date = new Date()) {
  const [requests, recent] = await Promise.all([
    db
      .select({ householdId: songRequests.householdId, title: songRequests.title, artist: songRequests.artist })
      .from(songRequests)
      .orderBy(songRequests.id),
    db
      .select({ title: djQueueItems.title, artist: djQueueItems.artist, songKey: djQueueItems.songKey })
      .from(djQueueItems)
      .where(
        or(
          inArray(djQueueItems.status, [...ACTIVE_STATUSES]),
          gt(djQueueItems.createdAt, new Date(now.getTime() - FALLBACK_MEMORY_MS)),
        ),
      ),
  ]);
  return pickFallback(buildPlaylist(requests), recent);
}

/**
 * Put the next reply-card song on the list, so djay is not left to run
 * dry. It goes on as nobody's request and with no votes, so it sorts
 * behind anything a guest asks for in the meantime and counts against no
 * household's limit; guests can still vote it up, or off. Returns whether
 * one was added.
 */
async function addFallback(now: Date): Promise<boolean> {
  const entry = await replyCardFallback(now);
  if (!entry) return false;
  const rows = await db
    .insert(djQueueItems)
    .values({
      title: entry.title,
      artist: entry.artist,
      songKey: songKey(entry.title, entry.artist),
      householdId: null,
      fromReplyCards: true,
    })
    .onConflictDoNothing()
    .returning({ id: djQueueItems.id });
  fillCoversLater(rows.map((row) => row.id));
  return rows.length > 0;
}

/**
 * djay switched Automix off: its Queue ran dry, and it emptied the idle
 * deck as it did. Nothing the bridge handed it is still there, so every
 * cued request goes back to the app's list (`returned`) to be cued again
 * once the bridge has started Automix. Returns how many went back.
 */
export async function returnCues(): Promise<number> {
  const rows = await db
    .update(djQueueItems)
    .set({ status: transition("cued", "returned")!, cuedAt: null })
    .where(eq(djQueueItems.status, "cued"))
    .returning({ id: djQueueItems.id });
  return rows.length;
}

// ---------------------------------------------------------------------------
// Effects (`dj-effects.ts`).

/** The laptop's list of effects, as it reported it: the planner's buttons. */
export async function recordBridgeEffects(names: readonly string[]): Promise<void> {
  await updateFloor({ bridgeEffects: effectList(names) });
}

/**
 * The couple pressed an effect. Refused when the laptop has not said it
 * has one by that name: djay would not know what to do with it.
 */
export async function requestEffect(name: string): Promise<"queued" | "unknown"> {
  const floor = await getFloor();
  if (!floor.bridgeEffects.includes(name)) return "unknown";
  await db.insert(djEffects).values({ name });
  return "queued";
}

/**
 * Hand the bridge every press it has not had, stamping each as sent in
 * the same statement, so two polls at once cannot both collect one. A
 * press older than the TTL is left behind for good: late is worse than
 * never for an effect. If the answer is lost on its way to the laptop,
 * the press is lost with it, which is the right way round to fail -
 * at most once.
 */
async function collectEffects(now: Date): Promise<{ id: number; name: string }[]> {
  const rows = await db
    .update(djEffects)
    .set({ sentAt: now })
    .where(
      and(
        isNull(djEffects.sentAt),
        gt(djEffects.requestedAt, new Date(now.getTime() - EFFECT_TTL_MS)),
      ),
    )
    .returning({ id: djEffects.id, name: djEffects.name });
  return rows.sort((a, b) => a.id - b.id);
}

/** The latest press, so the planner can say whether the laptop collected it. */
export async function lastEffectPress(): Promise<EffectPress | null> {
  const [row] = await db
    .select({ name: djEffects.name, requestedAt: djEffects.requestedAt, sentAt: djEffects.sentAt })
    .from(djEffects)
    .orderBy(desc(djEffects.id))
    .limit(1);
  return row ?? null;
}
