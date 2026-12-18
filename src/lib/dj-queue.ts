import { cleanSongText, sameSongLoosely, songKey } from "./songs";

/**
 * The dance floor's request queue, the pure half.
 *
 * Guests add songs from their phones, vote the ones they want up the
 * list and the ones they do not down it, and vote to skip what is
 * playing. djay Pro does the playing, on
 * a Mac at the venue, and a small bridge script on that Mac is the only
 * thing that talks to it (`bridge/dj/`). Everything that decides what
 * happens next - which request goes to djay, whether a song has been
 * voted off, what a report from the bridge means - is in here, so the
 * guests' page, the couple's page and the bridge's endpoint cannot
 * disagree about it.
 *
 * Nothing here touches the network or the database.
 */

/**
 * Where a request is in its life.
 *
 * - `queued`: waiting in the app; votes still move it.
 * - `cued`: added to djay's Queue, so in djay's line - next, or behind
 *   the request that is. Its place is djay's now, in the order it was
 *   cued (`cuedAt`).
 * - `playing`: what the bridge last saw on air.
 * - `played`, `skipped`, `removed`, `unavailable`: over. `unavailable`
 *   is a request djay could not be given; it is simply dropped, and
 *   anyone who still wants it asks again.
 */
export const QUEUE_STATUSES = [
  "queued",
  "cued",
  "playing",
  "played",
  "skipped",
  "removed",
  "unavailable",
] as const;
export type QueueStatus = (typeof QUEUE_STATUSES)[number];

/** Statuses a song can only hold once at a time - see the unique index. */
export const ACTIVE_STATUSES = [
  "queued",
  "cued",
  "playing",
] as const satisfies readonly QueueStatus[];

export function isActive(status: QueueStatus): boolean {
  return (ACTIVE_STATUSES as readonly QueueStatus[]).includes(status);
}

/**
 * Songs one asker may have waiting at once. Two, so one table cannot
 * fill the night; a slot comes back as soon as djay has the song.
 */
export const MAX_WAITING = 2;

/**
 * How long a skipped song is off the menu. A song that played to the end
 * can be asked for again at once - if the room wants "Mr Brightside"
 * twice, that is the room's call. One the floor voted off (or the couple
 * skipped) cannot, or the people who voted it off would watch it come
 * straight back.
 */
export const SKIP_GAP_MS = 90 * 60 * 1000;

/**
 * Votes needed before a song on air is skipped, unless the couple change
 * it - and down votes needed before a waiting one leaves (`leaving`).
 */
export const DEFAULT_SKIP_VOTES_NEEDED = 5;

/**
 * How many requests djay holds at once: the one it plays next, and the
 * one behind it.
 *
 * Automix plays from djay's Queue, and the moment a mix ends it loads the
 * Queue's next song onto the deck the mix freed. Holding two means that
 * song is already a request: a song skipped as soon as it comes on is
 * followed by the next request at once, not by whatever was there while
 * the bridge spends half a minute loading one. Not more than two,
 * because a request djay holds is out of the votes' reach - djay has no
 * way to move one, so what it holds plays in the order it was given.
 */
export const CUE_DEPTH = 2;

/**
 * Who is asking, and voting. A guest reaches the dance floor one of two
 * ways, and each is its own identity:
 *
 * - through their household's invitation link, where the household is
 *   the asker, exactly as on the reply card;
 * - through the QR code at the venue, which names nobody, so the phone
 *   is the asker - an anonymous cookie, stored here only as its hash
 *   (`src/lib/public/dance-phone.ts`).
 *
 * One person could be both, from two links. That is fine: the limits are
 * there so one table cannot fill the night, not to count heads exactly.
 */
export type Asker = { householdId: number } | { phoneKey: string };

/** The asker columns a request or a vote carries. Exactly one is set, or neither for the couple. */
export type AskerColumns = { householdId: number | null; phoneKey: string | null };

/** The columns a request or vote by this asker is written with. */
export function askerColumns(asker: Asker): AskerColumns {
  return "householdId" in asker
    ? { householdId: asker.householdId, phoneKey: null }
    : { householdId: null, phoneKey: asker.phoneKey };
}

/** Whether this row was asked for, or voted, by this asker. */
export function isAsker(row: AskerColumns, asker: Asker): boolean {
  return "householdId" in asker
    ? row.householdId === asker.householdId
    : row.phoneKey === asker.phoneKey;
}

/**
 * Who the dance floor takes requests from - the couple's one switch, with
 * a setting between shut and open. `venue` opens the QR code alone, so
 * the floor can run for the room (or be tried out on a phone) while every
 * invitation link still hides it; `everyone` opens both doors.
 */
export const FLOOR_ACCESS = ["closed", "venue", "everyone"] as const;
export type FloorAccess = (typeof FLOOR_ACCESS)[number];

/** The two ways onto the floor: an invitation link, or the venue's QR code. */
export type FloorDoor = "invitation" | "venue";

/** Whether the floor takes requests and votes through this door. */
export function floorIsOpen(access: FloorAccess, door: FloorDoor): boolean {
  return access === "everyone" || (access === "venue" && door === "venue");
}

/** The door an asker came in by: a household holds an invitation, a phone scanned the code. */
export function doorOf(asker: Asker): FloorDoor {
  return "householdId" in asker ? "invitation" : "venue";
}

export type QueueItem = {
  id: number;
  title: string;
  artist: string | null;
  songKey: string;
  /**
   * Who asked: a household (invitation link) or a phone (the venue's QR
   * code). Both null when the couple added it, or the DJ played it off
   * their own bat.
   */
  householdId: number | null;
  phoneKey: string | null;
  status: QueueStatus;
  /** The couple pressed skip, or removed it after djay already had it. */
  skipRequested: boolean;
  createdAt: Date;
  cuedAt: Date | null;
  startedAt: Date | null;
  endedAt: Date | null;
};

/**
 * `up` and `down` are what an asker thinks of a waiting song, and they
 * hold one or the other, never both: the database's
 * `dj_votes_*_direction` indexes are the lock, and voting one way takes
 * back the other (`public/mutations.ts`). `skip` is a separate question,
 * asked only of the song on air.
 */
export type VoteKind = "up" | "down" | "skip";
export type Vote = AskerColumns & { itemId: number; kind: VoteKind };

/** Votes of one kind, by item. */
export function tally(votes: readonly Vote[], kind: VoteKind): Map<number, number> {
  const counts = new Map<number, number>();
  for (const vote of votes) {
    if (vote.kind !== kind) continue;
    counts.set(vote.itemId, (counts.get(vote.itemId) ?? 0) + 1);
  }
  return counts;
}

export type RankedItem<I extends QueueItem = QueueItem> = I & { upVotes: number; downVotes: number };

/**
 * What is waiting, in the order it will go to djay: the most up votes
 * net of down votes first, then first asked. Requesting a song counts as
 * the asker's vote for it, so a fresh request starts on one, not zero.
 *
 * Net, not a ratio or a share: one table's lone request is not "100%
 * wanted", and a song half the room loves and half the room loathes
 * should wait behind one the room merely likes.
 */
export function upcoming<I extends QueueItem>(
  items: readonly I[],
  votes: readonly Vote[],
): RankedItem<I>[] {
  const ups = tally(votes, "up");
  const downs = tally(votes, "down");
  return items
    .filter((item) => item.status === "queued")
    .map((item) => ({ ...item, upVotes: ups.get(item.id) ?? 0, downVotes: downs.get(item.id) ?? 0 }))
    .sort(
      (a, b) =>
        b.upVotes - b.downVotes - (a.upVotes - a.downVotes) ||
        a.createdAt.getTime() - b.createdAt.getTime() ||
        a.id - b.id,
    );
}

/**
 * Waiting songs the floor has voted off: at least as many down votes as it
 * takes to skip a song on air, and more down votes than up.
 *
 * The same threshold as a skip, because it is the same crowd saying the
 * same thing a few minutes earlier. Not "down to 0": a request starts on
 * one vote, its asker's own, so a single thumb against would be enough.
 * Outnumbering the up votes as well, because unlike a song on air a
 * waiting one has people who asked for it and are still waiting - five who
 * hate it should not take it off ten who want it. Merely sinking it is
 * what the order is for.
 *
 * Such a song is *leaving*, not gone. It stays on the list, marked, until
 * the next song starts (`leavingAt`), which gives anyone who wants it the
 * length of a song to vote it back up. djay is not handed it meanwhile
 * (`nextToCue`): a song djay holds is out of the votes' reach, so cueing
 * it would settle the question early.
 */
export function leaving(
  items: readonly Pick<QueueItem, "id" | "status">[],
  votes: readonly Vote[],
  votesNeeded: number,
): number[] {
  const ups = tally(votes, "up");
  const downs = tally(votes, "down");
  return items
    .filter((item) => {
      if (item.status !== "queued") return false;
      const down = downs.get(item.id) ?? 0;
      return down >= Math.max(1, votesNeeded) && down > (ups.get(item.id) ?? 0);
    })
    .map((item) => item.id);
}

/**
 * The leaving songs (`leaving`) to take off now that `plan` has been
 * worked out from a report of what is on air: all of them once a new song
 * has started, none while the same song plays on or the room is quiet.
 * They go the way a skipped song goes (`voted_down`), off the list and off
 * the menu for `SKIP_GAP_MS`. The song that has just come on is never one
 * of them - the DJ may have played it by hand - since it is on air.
 */
export function leavingAt(
  plan: Pick<OnAirPlan, "start" | "create">,
  items: readonly Pick<QueueItem, "id" | "status">[],
  votes: readonly Vote[],
  votesNeeded: number,
): number[] {
  if (plan.start === null && plan.create === null) return [];
  return leaving(items, votes, votesNeeded).filter((id) => id !== plan.start);
}

export type RequestRefusal = "already_queued" | "just_skipped" | "waiting_limit";

/**
 * Whether this asker may add this song now. The database's unique index
 * on active song keys is the real lock on duplicates; this is what lets
 * the page say why before anyone presses anything.
 */
export function checkRequest(
  key: string,
  asker: Asker,
  items: readonly QueueItem[],
  now: Date,
): { ok: true } | { ok: false; reason: RequestRefusal } {
  for (const item of items) {
    if (item.songKey !== key) continue;
    if (isActive(item.status)) return { ok: false, reason: "already_queued" };
    if (
      item.status === "skipped" &&
      item.endedAt !== null &&
      now.getTime() - item.endedAt.getTime() < SKIP_GAP_MS
    ) {
      return { ok: false, reason: "just_skipped" };
    }
  }
  if (waitingFor(asker, items) >= MAX_WAITING) {
    return { ok: false, reason: "waiting_limit" };
  }
  return { ok: true };
}

/** This asker's requests still waiting in the app, against `MAX_WAITING`. */
export function waitingFor(asker: Asker, items: readonly QueueItem[]): number {
  return items.filter((item) => item.status === "queued" && isAsker(item, asker)).length;
}

/** Whether the bridge should press Skip on this item. */
export function shouldSkip(
  item: Pick<QueueItem, "status" | "skipRequested">,
  skipVotes: number,
  skipVotesNeeded: number,
): boolean {
  if (item.status !== "playing") return false;
  return item.skipRequested || skipVotes >= Math.max(1, skipVotesNeeded);
}

/**
 * Whether the song on air can be skipped yet: djay holds the request that
 * follows it (`cued`). Until then skipping is shut, for the couple and the
 * floor alike, and the bridge is not asked to.
 *
 * A request reaches djay some seconds to half a minute after it is handed
 * over, and skips can come faster than that. Each one used up a song in
 * djay's line, and a skip with nothing lined up had djay mix into a song
 * of its own choosing - "Forever" came on that way, and the request on its
 * way played after it. "Something waiting in the app" is not enough: the
 * gap is exactly the time between the app having a song and djay having it.
 */
export function canSkip(items: readonly Pick<QueueItem, "status">[]): boolean {
  return items.some((item) => item.status === "cued");
}

/** What a guest is told while skipping is shut, on the button and in a refusal alike. */
export const SKIP_SHUT = "Skipping opens once the next song is lined up.";

/**
 * The request the bridge should hand djay next, or null when djay is
 * already holding enough. A song on its way off the list (`leaving`) is
 * never it: its fans have until the next song to vote it back up.
 */
export function nextToCue<I extends QueueItem>(
  items: readonly I[],
  votes: readonly Vote[],
  votesNeeded: number,
  depth: number = CUE_DEPTH,
): RankedItem<I> | null {
  const held = items.filter((item) => item.status === "cued").length;
  if (held >= depth) return null;
  const off = new Set(leaving(items, votes, votesNeeded));
  return upcoming(items, votes).find((item) => !off.has(item.id)) ?? null;
}

/**
 * How long a song stays out of the reply-card top-up once it has been on
 * the list in any way - asked for, played, skipped, removed. Long enough
 * for one night, so the top-up never plays a song twice or brings back
 * one the couple took off; short enough that a rehearsal the week before
 * does not use up the list.
 */
export const FALLBACK_MEMORY_MS = 12 * 60 * 60 * 1000;

/**
 * Whether the app should add a song from the reply cards: djay has room
 * for another request and nothing the floor still wants is waiting.
 *
 * djay plays from its Queue, and when that runs dry Automix switches
 * itself off and the room goes quiet after the song on air. The songs the
 * households asked for on their reply cards are what keeps it going
 * between guests' requests - one at a time, only when nothing else is
 * waiting, so a guest's request always goes ahead of them.
 */
export function needsFallback(
  items: readonly QueueItem[],
  votes: readonly Vote[],
  votesNeeded: number,
): boolean {
  const held = items.filter((item) => item.status === "cued").length;
  return held < CUE_DEPTH && nextToCue(items, votes, votesNeeded) === null;
}

/**
 * The reply-card song to add next: the first of `entries` (most-asked
 * first, as `buildPlaylist` orders them) that is not among `recent`, the
 * songs that have been on the list within `FALLBACK_MEMORY_MS`. Matched
 * by `songKey` and then `sameSongLoosely`, as what is on air is matched to
 * a request, because a song the DJ played unasked carries djay's spelling
 * of the credits rather than the catalogue's.
 */
export function pickFallback<E extends { title: string; artist: string | null }>(
  entries: readonly E[],
  recent: readonly { title: string; artist: string | null; songKey: string }[],
): E | null {
  const keys = new Set(recent.map((row) => row.songKey));
  return (
    entries.find(
      (entry) =>
        !keys.has(songKey(entry.title, entry.artist)) && !recent.some((row) => sameSongLoosely(row, entry)),
    ) ?? null
  );
}

/**
 * The request the next cue goes behind in djay's line, or null when djay
 * holds none. Every request is added to the end of djay's Queue, so this
 * changes nothing about where it goes; it tells the bridge what it is
 * going behind, for its log and for knowing whether the new one is next.
 * It is the request cued earliest that djay still holds.
 */
export function cueAfter<I extends QueueItem>(items: readonly I[]): I | null {
  const held = items
    .filter((item) => item.status === "cued")
    .sort((a, b) => (a.cuedAt?.getTime() ?? 0) - (b.cuedAt?.getTime() ?? 0) || a.id - b.id);
  return held[0] ?? null;
}

/**
 * Something that happens to a request. The bridge causes the first four;
 * the couple cause `removed`, and the floor `voted_down` (see
 * `leaving`). Going on air and coming off it are not events the bridge
 * sends one by one - see `planOnAir`.
 */
export type QueueEvent =
  | "cued"
  | "cue_failed"
  | "returned"
  | "started"
  | "ended"
  | "removed"
  | "voted_down";

/**
 * Where an event takes a request, or null when it cannot happen from
 * there. A late or repeated report from the bridge is therefore ignored
 * rather than dragging a finished song back to life.
 *
 * `cue_failed` drops the request rather than holding it for someone to
 * hunt for: whoever wanted it can ask again, and nothing waits behind it.
 *
 * `voted_down` ends a waiting request as `skipped`, which is what it is:
 * the floor voted it off and nobody saved it before the next song (see
 * `leaving`), and it is held off the menu for the same while as one
 * skipped on air. Only from `queued` - once djay has it, it is the skip
 * vote's to settle.
 *
 * `returned` hands a cued request back to the app: djay switched Automix
 * off because its Queue ran dry, and djay empties the idle deck when it
 * does, so whatever the bridge thought it held is not there. The request
 * waits in the app again, in its old place by votes, and is cued afresh.
 *
 * `started` is allowed from any waiting status, because the DJ is a
 * person and may simply play a requested song from djay's own library
 * before the bridge got to it. That counts.
 */
export function transition(
  status: QueueStatus,
  event: QueueEvent,
): QueueStatus | null {
  switch (event) {
    case "cued":
      return status === "queued" ? "cued" : null;
    case "cue_failed":
      return status === "queued" ? "unavailable" : null;
    case "returned":
      return status === "cued" ? "queued" : null;
    case "started":
      return status === "queued" || status === "cued" ? "playing" : null;
    case "ended":
      return status === "playing" ? "played" : null;
    case "voted_down":
      return status === "queued" ? "skipped" : null;
    case "removed":
      // A cued song is on djay's deck, where the app cannot reach in and
      // take it out; it is skipped when it comes on instead (`removal`).
      return status === "queued" ? "removed" : null;
  }
}

/**
 * What removing a request does: takes it off the list if it is still the
 * app's, or marks it to be skipped the moment it plays if djay already
 * has it - or is already playing it.
 */
export function removal(
  status: QueueStatus,
): "remove" | "skip_when_on" | "skip_now" | "nothing" {
  if (transition(status, "removed") !== null) return "remove";
  if (status === "cued") return "skip_when_on";
  if (status === "playing") return "skip_now";
  return "nothing";
}

/**
 * Songs djay was given that have evidently not landed in its line.
 *
 * A keystroke cannot tell you whether it worked: a search that found
 * nothing, or a dialog that took focus, looks exactly like success from
 * outside, and Claude can misjudge a screen. Left alone, a song like
 * that would sit "cued" for the rest of the night, holding one of djay's
 * two places, and the requests behind it would wait for nothing.
 *
 * So the room is the check. Once a request is cued, the songs that start
 * before it should only be the requests cued before it - they were ahead
 * of it in djay's line. Allow one other for a crossfade djay had already
 * lined up before the bridge got there. Two others starting after it and
 * still no sign of it means it is not coming, and it is dropped as
 * `unavailable`, the same as a cue that failed outright, so the next
 * request can go. If it was in djay after all and comes on, `planOnAir`
 * adds it back as the DJ's own choice.
 *
 * Counted in songs rather than minutes on purpose: half an hour of
 * speeches with the music down is not evidence of anything.
 */
export const STALE_AFTER_SONGS = 2;

export function staleCues(items: readonly QueueItem[]): number[] {
  const cuedBefore = (other: QueueItem, cued: QueueItem) =>
    other.cuedAt !== null && other.cuedAt.getTime() < cued.cuedAt!.getTime();
  return items
    .filter((item) => item.status === "cued" && item.cuedAt !== null)
    .filter(
      (cued) =>
        items.filter(
          (other) =>
            other.id !== cued.id &&
            other.startedAt !== null &&
            other.startedAt.getTime() > cued.cuedAt!.getTime() &&
            !cuedBefore(other, cued),
        ).length >= STALE_AFTER_SONGS,
    )
    .map((item) => item.id);
}

/** A song the bridge read off djay's decks. */
export type OnAir = { title: string; artist: string | null };

export type OnAirPlan = {
  /** Items to take off air, with how they ended. */
  end: { id: number; status: "played" | "skipped" }[];
  /** An existing request that has come on. */
  start: number | null;
  /** A song nobody requested that has come on: the DJ's own choice. */
  create: OnAir | null;
};

/**
 * Turn "this is what is on air now" into changes to the queue.
 *
 * The bridge reports what it sees rather than what it did, because what
 * it sees is the truth: the DJ can override anything from the laptop, and
 * the queue should follow the room rather than argue with it. So a song
 * that comes on is matched to a request by `songKey` - the same rule that
 * stops it being requested twice - or, failing that, by the same title
 * with one side crediting more artists (`sameSongLoosely`), and whatever
 * was playing before it has ended. It ended `skipped` if the couple asked for a skip or the
 * floor voted it off, otherwise `played`; the bridge pressing Skip and the song changing are one fact.
 *
 * `null` means nothing is on air. A song that is still on air is left
 * exactly as it is.
 */
export function planOnAir(
  items: readonly QueueItem[],
  seen: OnAir | null,
  /** Items the floor has voted off (`shouldSkip` on the votes). */
  votedOff: ReadonlySet<number> = new Set(),
): OnAirPlan {
  const clean: OnAir | null =
    seen === null || cleanSongText(seen.title) === ""
      ? null
      : { title: cleanSongText(seen.title), artist: cleanSongText(seen.artist) || null };
  const key = clean ? songKey(clean.title, clean.artist) : null;

  // Exactly the same song first; then one credited differently, which is
  // how a song looks when djay reports Apple Music's credits for a
  // request picked from the reply card's catalogue (`sameSongLoosely`).
  const find = (candidates: readonly QueueItem[]): QueueItem | undefined =>
    clean === null
      ? undefined
      : (candidates.find((item) => item.songKey === key) ??
        candidates.find((item) => sameSongLoosely(item, clean)));

  const playing = items.filter((item) => item.status === "playing");
  const stillOn = find(playing);

  const end = playing
    .filter((item) => item !== stillOn)
    .map((item) => ({
      id: item.id,
      status:
        item.skipRequested || votedOff.has(item.id) ? ("skipped" as const) : ("played" as const),
    }));

  if (clean === null || key === null || stillOn) {
    return { end, start: null, create: null };
  }

  // Prefer what djay was given; then anything else of ours with that key.
  const preference: QueueStatus[] = ["cued", "queued"];
  for (const status of preference) {
    const match = find(items.filter((item) => item.status === status));
    if (match) return { end, start: match.id, create: null };
  }
  return { end, start: null, create: clean };
}

/** What a guest is told when a request is turned away. */
export function describeRefusal(reason: RequestRefusal): string {
  switch (reason) {
    case "already_queued":
      return "That one is already on the list - give it a vote instead.";
    case "just_skipped":
      return "That one was skipped a little while ago. Try again later.";
    case "waiting_limit":
      // The same sentence as the floor's request bar and its help, so the
      // limit is only ever explained one way.
      return `You can have ${MAX_WAITING} songs waiting at a time. Once one is up next, ask for another.`;
  }
}
