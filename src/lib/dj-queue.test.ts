import { describe, expect, it } from "vitest";
import {
  CUE_DEPTH,
  FLOOR_ACCESS,
  MAX_WAITING,
  askerColumns,
  QUEUE_STATUSES,
  SKIP_GAP_MS,
  canSkip,
  checkRequest,
  cueAfter,
  doorOf,
  floorIsOpen,
  isAsker,
  leaving,
  leavingAt,
  needsFallback,
  pickFallback,
  nextToCue,
  planOnAir,
  removal,
  shouldSkip,
  staleCues,
  tally,
  transition,
  upcoming,
  waitingFor,
  type QueueEvent,
  type QueueItem,
  type Vote,
} from "./dj-queue";
import { songKey } from "./songs";

const T0 = new Date("2027-03-20T08:00:00Z");
const minutes = (n: number) => new Date(T0.getTime() + n * 60 * 1000);

let nextId = 1;
function item(overrides: Partial<QueueItem> & { title: string; artist?: string | null }): QueueItem {
  const artist = overrides.artist ?? null;
  return {
    id: nextId++,
    householdId: 1,
    phoneKey: null,
    status: "queued",
    skipRequested: false,
    createdAt: T0,
    cuedAt: null,
    startedAt: null,
    endedAt: null,
    songKey: songKey(overrides.title, artist),
    ...overrides,
    artist,
  };
}

const up = (itemId: number, householdId: number): Vote => ({ itemId, householdId, phoneKey: null, kind: "up" });
const down = (itemId: number, householdId: number): Vote => ({ itemId, householdId, phoneKey: null, kind: "down" });
const skip = (itemId: number, householdId: number): Vote => ({ itemId, householdId, phoneKey: null, kind: "skip" });
const many = (vote: typeof up, itemId: number, count: number, from = 100): Vote[] =>
  Array.from({ length: count }, (_, i) => vote(itemId, from + i));

describe("upcoming", () => {
  it("puts the most wanted first, then the first asked", () => {
    const early = item({ title: "September", artist: "Earth, Wind & Fire", createdAt: minutes(0) });
    const late = item({ title: "Valerie", artist: "Amy Winehouse", createdAt: minutes(5) });
    const loved = item({ title: "Dancing Queen", artist: "ABBA", createdAt: minutes(9) });
    const order = upcoming(
      [late, loved, early],
      [up(loved.id, 1), up(loved.id, 2), up(early.id, 3), up(late.id, 4)],
    );
    expect(order.map((i) => i.title)).toEqual(["Dancing Queen", "September", "Valerie"]);
    expect(order[0].upVotes).toBe(2);
  });

  it("only lists what is still the app's to order", () => {
    const statuses = QUEUE_STATUSES.map((status) => item({ title: `Song ${status}`, status }));
    expect(upcoming(statuses, []).map((i) => i.status)).toEqual(["queued"]);
  });

  it("ignores skip votes when ordering", () => {
    const a = item({ title: "A", createdAt: minutes(0) });
    const b = item({ title: "B", createdAt: minutes(1) });
    expect(upcoming([a, b], [skip(b.id, 1), skip(b.id, 2)])[0].id).toBe(a.id);
  });

  it("orders by up votes net of down votes", () => {
    const divisive = item({ title: "Divisive", createdAt: minutes(0) });
    const liked = item({ title: "Liked", createdAt: minutes(1) });
    const order = upcoming(
      [divisive, liked],
      [...many(up, divisive.id, 5), ...many(down, divisive.id, 4, 200), ...many(up, liked.id, 2)],
    );
    expect(order.map((i) => i.title)).toEqual(["Liked", "Divisive"]);
    expect(order[1]).toMatchObject({ upVotes: 5, downVotes: 4 });
  });

  it("sinks a song below one nobody has voted on at all", () => {
    const sunk = item({ title: "Sunk", createdAt: minutes(0) });
    const fresh = item({ title: "Fresh", createdAt: minutes(5) });
    expect(upcoming([sunk, fresh], [down(sunk.id, 1)]).map((i) => i.title)).toEqual(["Fresh", "Sunk"]);
  });

  it("still breaks a tie on net votes by who asked first", () => {
    const early = item({ title: "Early", createdAt: minutes(0) });
    const late = item({ title: "Late", createdAt: minutes(5) });
    const order = upcoming([late, early], [up(early.id, 1), down(early.id, 2), up(late.id, 3), down(late.id, 4)]);
    expect(order.map((i) => i.title)).toEqual(["Early", "Late"]);
  });
});

describe("leaving", () => {
  const NEEDED = 3;

  it("keeps a lone request when one vote takes it to 0", () => {
    const song = item({ title: "Macarena" });
    // The asker's own vote, as a request is made with.
    expect(leaving([song], [up(song.id, 1), down(song.id, 2)], NEEDED)).toEqual([]);
  });

  it("marks a song once its down votes reach the skip threshold and outnumber its up votes", () => {
    const song = item({ title: "Macarena" });
    const votes = [up(song.id, 1), ...many(down, song.id, NEEDED, 200)];
    expect(leaving([song], votes, NEEDED)).toEqual([song.id]);
    expect(leaving([song], votes.slice(0, -1), NEEDED)).toEqual([]);
  });

  it("keeps a song as many want as are against it, however many that is", () => {
    const song = item({ title: "Mr Brightside" });
    const votes = [...many(up, song.id, 5), ...many(down, song.id, 5, 200)];
    expect(leaving([song], votes, NEEDED)).toEqual([]);
  });

  it("lets its fans vote it back up", () => {
    const song = item({ title: "Mr Brightside" });
    const off = [up(song.id, 1), ...many(down, song.id, NEEDED, 200)];
    expect(leaving([song], off, NEEDED)).toEqual([song.id]);
    expect(leaving([song], [...off, ...many(up, song.id, 2, 300)], NEEDED)).toEqual([]);
  });

  it("takes the threshold even for a reply-card song with no votes for it", () => {
    const song = item({ title: "From the cards", householdId: null });
    expect(leaving([song], [], NEEDED)).toEqual([]);
    expect(leaving([song], many(down, song.id, NEEDED - 1), NEEDED)).toEqual([]);
    expect(leaving([song], many(down, song.id, NEEDED), NEEDED)).toEqual([song.id]);
  });

  it("never reads a threshold below one vote as no votes at all", () => {
    const song = item({ title: "From the cards", householdId: null });
    expect(leaving([song], [], 0)).toEqual([]);
    expect(leaving([song], [down(song.id, 1)], 0)).toEqual([song.id]);
  });

  it("only touches what is still waiting in the app", () => {
    const statuses = QUEUE_STATUSES.map((status) => item({ title: `Song ${status}`, status }));
    const votes = statuses.flatMap((s) => many(down, s.id, NEEDED));
    expect(leaving(statuses, votes, NEEDED)).toEqual([statuses.find((s) => s.status === "queued")!.id]);
  });

  it("ignores skip votes", () => {
    const song = item({ title: "Song" });
    expect(leaving([song], many(skip, song.id, 5), NEEDED)).toEqual([]);
  });
});

describe("leavingAt", () => {
  const NEEDED = 2;
  const off = (song: QueueItem) => [up(song.id, 1), ...many(down, song.id, NEEDED, 200)];
  const own = { start: null, create: { title: "Own", artist: null } };

  it("takes leaving songs off when a request comes on", () => {
    const going = item({ title: "Macarena" });
    const next = item({ title: "Valerie", status: "cued" });
    expect(leavingAt({ start: next.id, create: null }, [going, next], off(going), NEEDED)).toEqual([going.id]);
  });

  it("takes them off when the DJ's own choice comes on", () => {
    const going = item({ title: "Macarena" });
    expect(leavingAt(own, [going], off(going), NEEDED)).toEqual([going.id]);
  });

  it("keeps them while the same song plays on, or the room is quiet", () => {
    const going = item({ title: "Macarena" });
    expect(leavingAt({ start: null, create: null }, [going], off(going), NEEDED)).toEqual([]);
  });

  it("never takes off the song that has just come on", () => {
    const going = item({ title: "Macarena" });
    expect(leavingAt({ start: going.id, create: null }, [going], off(going), NEEDED)).toEqual([]);
  });

  it("keeps a song voted back up in time", () => {
    const saved = item({ title: "Macarena" });
    const votes = [...off(saved), ...many(up, saved.id, 2, 300)];
    expect(leavingAt(own, [saved], votes, NEEDED)).toEqual([]);
  });

  it("keeps a song short of the threshold", () => {
    const song = item({ title: "Macarena" });
    expect(leavingAt(own, [song], [up(song.id, 1), down(song.id, 2)], NEEDED)).toEqual([]);
  });
});

describe("tally", () => {
  it("counts one kind of vote per item", () => {
    const counts = tally([up(1, 1), up(1, 2), skip(1, 3), up(2, 1)], "up");
    expect(counts.get(1)).toBe(2);
    expect(counts.get(2)).toBe(1);
    expect(tally([up(1, 1)], "skip").size).toBe(0);
  });
});

describe("checkRequest", () => {
  it("lets a fresh song through", () => {
    expect(checkRequest(songKey("Valerie", "Amy Winehouse"), { householdId: 1 }, [], T0)).toEqual({ ok: true });
  });

  it("refuses a song already waiting, cued or on air, whoever asked", () => {
    for (const status of ["queued", "cued", "playing"] as const) {
      const existing = item({ title: "Valerie", artist: "Amy Winehouse", status, householdId: 7 });
      // The same song spelled differently is the same song.
      expect(checkRequest(songKey("valerie (live)", "amy winehouse"), { householdId: 1 }, [existing], T0)).toEqual({
        ok: false,
        reason: "already_queued",
      });
    }
  });

  it("lets a song that played be asked for again straight away", () => {
    const done = item({ title: "Mr Brightside", status: "played", endedAt: T0 });
    expect(checkRequest(done.songKey, { householdId: 1 }, [done], minutes(1))).toEqual({ ok: true });
  });

  it("keeps a skipped song off the menu for a while", () => {
    const done = item({ title: "Mr Brightside", status: "skipped", endedAt: T0 });
    const key = done.songKey;
    expect(checkRequest(key, { householdId: 1 }, [done], minutes(30))).toEqual({ ok: false, reason: "just_skipped" });
    expect(checkRequest(key, { householdId: 1 }, [done], new Date(T0.getTime() + SKIP_GAP_MS))).toEqual({ ok: true });
  });

  it("does not hold a removed or unavailable song against anyone", () => {
    for (const status of ["removed", "unavailable"] as const) {
      const gone = item({ title: "Wonderwall", status, endedAt: T0 });
      expect(checkRequest(gone.songKey, { householdId: 1 }, [gone], minutes(1))).toEqual({ ok: true });
    }
  });

  it("caps how many songs one household has waiting", () => {
    const mine = Array.from({ length: MAX_WAITING }, (_, i) =>
      item({ title: `Mine ${i}`, householdId: 3 }),
    );
    const key = songKey("One more", null);
    expect(checkRequest(key, { householdId: 3 }, mine, T0)).toEqual({ ok: false, reason: "waiting_limit" });
    // Another household is not affected.
    expect(checkRequest(key, { householdId: 4 }, mine, T0)).toEqual({ ok: true });
  });

  it("caps a phone from the venue's QR code the same way, apart from any household", () => {
    const fromPhone = Array.from({ length: MAX_WAITING }, (_, i) =>
      item({ title: `Phone ${i}`, householdId: null, phoneKey: "phone-a" }),
    );
    const key = songKey("One more", null);
    expect(checkRequest(key, { phoneKey: "phone-a" }, fromPhone, T0)).toEqual({
      ok: false,
      reason: "waiting_limit",
    });
    expect(checkRequest(key, { phoneKey: "phone-b" }, fromPhone, T0)).toEqual({ ok: true });
    // The couple's own songs (neither column set) belong to no asker at all.
    expect(checkRequest(key, { householdId: 1 }, fromPhone, T0)).toEqual({ ok: true });
  });

  it("gives a slot back once djay has the song", () => {
    const mine = Array.from({ length: MAX_WAITING }, (_, i) =>
      item({ title: `Mine ${i}`, householdId: 3, status: i === 0 ? "cued" : "queued" }),
    );
    expect(checkRequest(songKey("One more", null), { householdId: 3 }, mine, T0)).toEqual({ ok: true });
  });

  it("gives a slot back, and the song, when djay could not be given it", () => {
    const mine = Array.from({ length: MAX_WAITING }, (_, i) =>
      item({ title: `Mine ${i}`, householdId: 3, status: i === 0 ? "unavailable" : "queued" }),
    );
    expect(checkRequest(songKey("One more", null), { householdId: 3 }, mine, T0)).toEqual({ ok: true });
    // Asking again for the one that failed is allowed straight away.
    expect(checkRequest(mine[0].songKey, { householdId: 3 }, mine, T0)).toEqual({ ok: true });
  });
});

describe("floorIsOpen", () => {
  it("shuts both doors while closed", () => {
    expect(floorIsOpen("closed", "invitation")).toBe(false);
    expect(floorIsOpen("closed", "venue")).toBe(false);
  });

  it("opens only the QR code at venue, so invitations still hide the floor", () => {
    expect(floorIsOpen("venue", "venue")).toBe(true);
    expect(floorIsOpen("venue", "invitation")).toBe(false);
  });

  it("opens both doors for everyone", () => {
    expect(floorIsOpen("everyone", "invitation")).toBe(true);
    expect(floorIsOpen("everyone", "venue")).toBe(true);
  });

  it("never opens an invitation link without also opening the QR code", () => {
    for (const access of FLOOR_ACCESS) {
      if (floorIsOpen(access, "invitation")) expect(floorIsOpen(access, "venue")).toBe(true);
    }
  });

  it("knows a household by its invitation and a phone by the QR code", () => {
    expect(doorOf({ householdId: 3 })).toBe("invitation");
    expect(doorOf({ phoneKey: "abc" })).toBe("venue");
  });
});

describe("isAsker and waitingFor", () => {
  it("tells a household and a phone apart, and matches neither to the couple's songs", () => {
    const household = item({ title: "A", householdId: 5 });
    const phone = item({ title: "B", householdId: null, phoneKey: "k" });
    const couple = item({ title: "C", householdId: null });
    expect(isAsker(household, { householdId: 5 })).toBe(true);
    expect(isAsker(household, { phoneKey: "k" })).toBe(false);
    expect(isAsker(phone, { phoneKey: "k" })).toBe(true);
    expect(isAsker(phone, { householdId: 5 })).toBe(false);
    expect(isAsker(couple, { householdId: 5 })).toBe(false);
    expect(isAsker(couple, { phoneKey: "k" })).toBe(false);
  });

  it("writes exactly one asker column, which isAsker then recognises", () => {
    expect(askerColumns({ householdId: 5 })).toEqual({ householdId: 5, phoneKey: null });
    expect(askerColumns({ phoneKey: "k" })).toEqual({ householdId: null, phoneKey: "k" });
    expect(isAsker(askerColumns({ phoneKey: "k" }), { phoneKey: "k" })).toBe(true);
  });

  it("counts only what is still waiting in the app", () => {
    const items = [
      item({ title: "A", householdId: null, phoneKey: "k" }),
      item({ title: "B", householdId: null, phoneKey: "k", status: "cued" }),
      item({ title: "C", householdId: null, phoneKey: "k", status: "played" }),
      item({ title: "D", householdId: null, phoneKey: "other" }),
    ];
    expect(waitingFor({ phoneKey: "k" }, items)).toBe(1);
  });
});

describe("shouldSkip", () => {
  it("skips once enough households have voted", () => {
    const playing = { status: "playing" as const, skipRequested: false };
    expect(shouldSkip(playing, 4, 5)).toBe(false);
    expect(shouldSkip(playing, 5, 5)).toBe(true);
  });

  it("skips when the couple asked, whatever the votes", () => {
    expect(shouldSkip({ status: "playing", skipRequested: true }, 0, 5)).toBe(true);
  });

  it("never skips something that is not on air", () => {
    for (const status of QUEUE_STATUSES.filter((s) => s !== "playing")) {
      expect(shouldSkip({ status, skipRequested: true }, 99, 1)).toBe(false);
    }
  });

  it("treats a threshold below one as one, so no song is skipped on zero votes", () => {
    const playing = { status: "playing" as const, skipRequested: false };
    expect(shouldSkip(playing, 0, 0)).toBe(false);
    expect(shouldSkip(playing, 1, 0)).toBe(true);
  });
});

describe("canSkip", () => {
  it("opens once djay holds the next request", () => {
    expect(canSkip([{ status: "playing" }, { status: "cued" }])).toBe(true);
  });

  it("stays shut while the next song is only waiting in the app", () => {
    expect(canSkip([{ status: "playing" }, { status: "queued" }, { status: "queued" }])).toBe(false);
  });

  it("stays shut with nothing lined up at all", () => {
    expect(canSkip([{ status: "playing" }])).toBe(false);
    expect(canSkip([])).toBe(false);
  });

  it("is not opened by songs that are over", () => {
    expect(
      canSkip([{ status: "playing" }, { status: "played" }, { status: "skipped" }, { status: "unavailable" }]),
    ).toBe(false);
  });
});

describe("nextToCue", () => {
  it("hands djay the top of the list", () => {
    const a = item({ title: "A", createdAt: minutes(0) });
    const b = item({ title: "B", createdAt: minutes(1) });
    expect(nextToCue([a, b], [up(b.id, 1)], 5)?.id).toBe(b.id);
  });

  it("waits while djay is already holding enough", () => {
    const held = Array.from({ length: CUE_DEPTH }, (_, i) => item({ title: `Held ${i}`, status: "cued" }));
    const waiting = item({ title: "Waiting" });
    expect(nextToCue([...held, waiting], [], 5)).toBeNull();
  });

  it("moves on past a song djay could not be given", () => {
    const failed = item({ title: "Obscure B-side", status: "unavailable" });
    const waiting = item({ title: "Waiting" });
    expect(nextToCue([failed, waiting], [], 5)?.id).toBe(waiting.id);
  });

  it("passes over a song on its way off the list, so its fans can still save it", () => {
    const off = item({ title: "Leaving", createdAt: minutes(0) });
    const next = item({ title: "Next", createdAt: minutes(1) });
    // Alone, the leaving song would be cued as the only thing waiting.
    expect(nextToCue([off, next], many(down, off.id, 2), 2)?.id).toBe(next.id);
    expect(nextToCue([off], many(down, off.id, 2), 2)).toBeNull();
    // Short of the threshold it is only sunk, and still played in its turn.
    expect(nextToCue([off], many(down, off.id, 2), 3)?.id).toBe(off.id);
  });

  it("has nothing to cue when nothing is waiting", () => {
    expect(nextToCue([item({ title: "On", status: "playing" })], [], 5)).toBeNull();
  });

  it("hands djay a second request while it holds one", () => {
    expect(CUE_DEPTH).toBe(2);
    const held = item({ title: "Held", status: "cued", cuedAt: minutes(0) });
    const waiting = item({ title: "Waiting" });
    expect(nextToCue([held, waiting], [], 5)?.id).toBe(waiting.id);
  });
});

describe("needsFallback", () => {
  it("wants a reply-card song when nothing is waiting and djay has room", () => {
    expect(needsFallback([item({ title: "On", status: "playing" })], [], 5)).toBe(true);
    expect(needsFallback([item({ title: "Held", status: "cued", cuedAt: minutes(0) })], [], 5)).toBe(true);
  });

  it("leaves it while a guest's request is waiting", () => {
    expect(needsFallback([item({ title: "Waiting" })], [], 5)).toBe(false);
  });

  it("counts a song on its way off the list as nothing waiting", () => {
    const off = item({ title: "Leaving" });
    expect(needsFallback([off], many(down, off.id, 2), 2)).toBe(true);
  });

  it("leaves it while djay holds as many as it takes", () => {
    const held = Array.from({ length: CUE_DEPTH }, (_, i) =>
      item({ title: `Held ${i}`, status: "cued", cuedAt: minutes(i) }),
    );
    expect(needsFallback(held, [], 5)).toBe(false);
  });
});

describe("pickFallback", () => {
  const entries = [
    { title: "Dancing Queen", artist: "ABBA" },
    { title: "Jai Ho!", artist: "A. R. Rahman" },
    { title: "Valerie", artist: "Amy Winehouse" },
  ];
  const row = (title: string, artist: string | null) => ({ title, artist, songKey: songKey(title, artist) });

  it("takes the most asked for that has not been on", () => {
    expect(pickFallback(entries, [])?.title).toBe("Dancing Queen");
    expect(pickFallback(entries, [row("Dancing Queen", "ABBA")])?.title).toBe("Jai Ho!");
  });

  it("knows a song the DJ played under djay's spelling of the credits", () => {
    const played = [row("Dancing Queen", "ABBA"), row("Jai Ho!", "A.R. Rahman & The Pussycat Dolls")];
    expect(pickFallback(entries, played)?.title).toBe("Valerie");
  });

  it("has nothing once every song has been on", () => {
    expect(pickFallback(entries, entries.map((e) => row(e.title, e.artist)))).toBeNull();
    expect(pickFallback([], [])).toBeNull();
  });
});

describe("cueAfter", () => {
  it("sends a request to the front when djay holds none", () => {
    expect(cueAfter([item({ title: "On", status: "playing" }), item({ title: "Waiting" })])).toBeNull();
  });

  it("puts a request behind the one djay already holds", () => {
    const held = item({ title: "Held", status: "cued", cuedAt: minutes(2) });
    expect(cueAfter([item({ title: "Waiting" }), held])?.id).toBe(held.id);
  });

  it("names the request cued first, which is the one djay plays next", () => {
    const second = item({ title: "Second", status: "cued", cuedAt: minutes(5) });
    const first = item({ title: "First", status: "cued", cuedAt: minutes(1) });
    expect(cueAfter([second, first])?.id).toBe(first.id);
  });
});

describe("transition", () => {
  const cases: [string, QueueEvent, string | null][] = [
    ["queued", "cued", "cued"],
    ["playing", "cued", null],
    ["queued", "cue_failed", "unavailable"],
    ["cued", "cue_failed", null],
    ["cued", "started", "playing"],
    ["queued", "started", "playing"],
    ["played", "started", null],
    ["skipped", "started", null],
    ["removed", "started", null],
    ["playing", "ended", "played"],
    ["cued", "ended", null],
    ["queued", "removed", "removed"],
    ["cued", "removed", null],
    ["playing", "removed", null],
    ["queued", "voted_down", "skipped"],
    ["cued", "voted_down", null],
    ["playing", "voted_down", null],
    ["cued", "returned", "queued"],
    ["queued", "returned", null],
    ["playing", "returned", null],
  ];
  it.each(cases)("%s --%s--> %s", (from, event, to) => {
    expect(transition(from as QueueItem["status"], event)).toBe(to);
  });

  it("never revives a finished song", () => {
    const events: QueueEvent[] = ["cued", "cue_failed", "returned", "started", "ended", "removed", "voted_down"];
    for (const status of ["played", "skipped", "removed", "unavailable"] as const) {
      for (const event of events) expect(transition(status, event)).toBeNull();
    }
  });
});

describe("removal", () => {
  it("takes a request off the list while it is still the app's", () => {
    expect(removal("queued")).toBe("remove");
  });

  it("skips a song djay already holds when it comes on", () => {
    expect(removal("cued")).toBe("skip_when_on");
    expect(removal("playing")).toBe("skip_now");
  });

  it("does nothing to a song that is over", () => {
    expect(removal("played")).toBe("nothing");
  });
});

describe("planOnAir", () => {
  it("starts the cued request that has come on", () => {
    const cued = item({ title: "Valerie", artist: "Amy Winehouse", status: "cued" });
    expect(planOnAir([cued], { title: "Valerie", artist: "Amy Winehouse" })).toEqual({
      end: [],
      start: cued.id,
      create: null,
    });
  });

  it("matches by song, not by spelling", () => {
    const cued = item({ title: "Valerie", artist: "Amy Winehouse", status: "cued" });
    expect(planOnAir([cued], { title: "Valerie (Live at BBC)", artist: "amy winehouse" }).start).toBe(cued.id);
  });

  it("matches a request djay reports with more artists credited", () => {
    // Picked from Deezer; djay reports Apple Music's credits for the same track.
    const cued = item({ title: "Jai Ho! (You Are My Destiny)", artist: "A. R. Rahman", status: "cued" });
    expect(
      planOnAir([cued], {
        title: "Jai Ho! (You Are My Destiny) [feat. Nicole Scherzinger]",
        artist: "A.R. Rahman & The Pussycat Dolls",
      }),
    ).toEqual({ end: [], start: cued.id, create: null });
  });

  it("keeps a loosely matched song on air on the next report", () => {
    const on = item({ title: "Jai Ho! (You Are My Destiny)", artist: "A. R. Rahman", status: "playing" });
    expect(
      planOnAir([on], { title: "Jai Ho! (You Are My Destiny)", artist: "A.R. Rahman & The Pussycat Dolls" }),
    ).toEqual({ end: [], start: null, create: null });
  });

  it("prefers an exact match over a loose one", () => {
    const loose = item({ title: "Shout", artist: "The Isley Brothers" });
    const exact = item({ title: "Shout", artist: "The Isley Brothers & Friends" });
    expect(planOnAir([loose, exact], { title: "Shout", artist: "The Isley Brothers & Friends" }).start).toBe(exact.id);
  });

  it("prefers the request djay was given, even when it only matches loosely", () => {
    const cued = item({ title: "Shout", artist: "The Isley Brothers", status: "cued" });
    const queued = item({ title: "Shout", artist: "The Isley Brothers & Friends" });
    expect(planOnAir([queued, cued], { title: "Shout", artist: "The Isley Brothers & Friends" }).start).toBe(cued.id);
  });

  it("does not take a different artist's song of the same name for the request", () => {
    const cued = item({ title: "Hallelujah", artist: "Jeff Buckley", status: "cued" });
    expect(planOnAir([cued], { title: "Hallelujah", artist: "Leonard Cohen" })).toEqual({
      end: [],
      start: null,
      create: { title: "Hallelujah", artist: "Leonard Cohen" },
    });
  });

  it("ends what was playing when something else comes on", () => {
    const was = item({ title: "September", status: "playing" });
    const cued = item({ title: "Valerie", artist: "Amy Winehouse", status: "cued" });
    expect(planOnAir([was, cued], { title: "Valerie", artist: "Amy Winehouse" })).toEqual({
      end: [{ id: was.id, status: "played" }],
      start: cued.id,
      create: null,
    });
  });

  it("records a song the couple skipped as skipped", () => {
    const was = item({ title: "Macarena", status: "playing", skipRequested: true });
    expect(planOnAir([was], { title: "Next", artist: null }).end).toEqual([{ id: was.id, status: "skipped" }]);
  });

  it("records a song the guests voted off as skipped", () => {
    const was = item({ title: "Macarena", status: "playing" });
    expect(planOnAir([was], { title: "Next", artist: null }, new Set([was.id])).end).toEqual([
      { id: was.id, status: "skipped" },
    ]);
  });

  it("leaves a song alone while it is still on", () => {
    const on = item({ title: "Valerie", artist: "Amy Winehouse", status: "playing" });
    expect(planOnAir([on], { title: "Valerie", artist: "Amy Winehouse" })).toEqual({
      end: [],
      start: null,
      create: null,
    });
  });

  it("takes a song the DJ chose themselves onto the list", () => {
    const queued = item({ title: "Something else" });
    expect(planOnAir([queued], { title: "  Shout ", artist: "The Isley Brothers" })).toEqual({
      end: [],
      start: null,
      create: { title: "Shout", artist: "The Isley Brothers" },
    });
  });

  it("counts a requested song the DJ played early as the request", () => {
    const queued = item({ title: "Shout", artist: "The Isley Brothers" });
    expect(planOnAir([queued], { title: "Shout", artist: "The Isley Brothers" }).start).toBe(queued.id);
  });

  it("prefers the request djay was given over a duplicate key elsewhere", () => {
    // Cannot happen with the unique index, but the choice should still be the cued one.
    const queued = item({ title: "Shout", status: "queued" });
    const cued = item({ title: "Shout", status: "cued" });
    expect(planOnAir([queued, cued], { title: "Shout", artist: null }).start).toBe(cued.id);
  });

  it("ends everything when nothing is on air", () => {
    const was = item({ title: "Last dance", status: "playing" });
    expect(planOnAir([was], null)).toEqual({ end: [{ id: was.id, status: "played" }], start: null, create: null });
    expect(planOnAir([was], { title: "   ", artist: null }).end).toHaveLength(1);
  });
});

describe("staleCues", () => {
  it("leaves a cue alone while the song before it plays", () => {
    const before = item({ title: "On now", status: "playing", startedAt: minutes(0) });
    const cued = item({ title: "Next", status: "cued", cuedAt: minutes(1) });
    expect(staleCues([before, cued])).toEqual([]);
  });

  it("allows one song to come on first, for a mix djay had already lined up", () => {
    const cued = item({ title: "Next", status: "cued", cuedAt: minutes(1) });
    const lined = item({ title: "Lined up", status: "playing", startedAt: minutes(3) });
    expect(staleCues([cued, lined])).toEqual([]);
  });

  it("gives up on a cue once two songs have started after it", () => {
    const cued = item({ title: "Next", status: "cued", cuedAt: minutes(1) });
    const a = item({ title: "A", status: "played", startedAt: minutes(3), endedAt: minutes(6) });
    const b = item({ title: "B", status: "playing", startedAt: minutes(6) });
    expect(staleCues([cued, a, b])).toEqual([cued.id]);
  });

  it("does not count time, only songs", () => {
    // An hour of speeches with nothing on air is not a failed cue.
    const cued = item({ title: "Next", status: "cued", cuedAt: minutes(1) });
    const before = item({ title: "Before", status: "played", startedAt: minutes(0), endedAt: minutes(2) });
    expect(staleCues([cued, before])).toEqual([]);
  });

  it("does not count the request cued before it, which djay plays first", () => {
    const first = item({ title: "First", status: "played", cuedAt: minutes(0), startedAt: minutes(2), endedAt: minutes(5) });
    const second = item({ title: "Second", status: "cued", cuedAt: minutes(1) });
    const lined = item({ title: "Lined up", status: "playing", startedAt: minutes(5) });
    expect(staleCues([first, second, lined])).toEqual([]);
  });

  it("still gives up on the second request once two others have come on", () => {
    const first = item({ title: "First", status: "played", cuedAt: minutes(0), startedAt: minutes(2), endedAt: minutes(5) });
    const second = item({ title: "Second", status: "cued", cuedAt: minutes(1) });
    const a = item({ title: "A", status: "played", startedAt: minutes(5), endedAt: minutes(8) });
    const b = item({ title: "B", status: "playing", startedAt: minutes(8) });
    expect(staleCues([first, second, a, b])).toEqual([second.id]);
  });

  it("counts a request cued after it as a stranger", () => {
    // Cued later means behind it in djay's line: if that one comes on
    // first, this one was not where the bridge thought.
    const cued = item({ title: "Next", status: "cued", cuedAt: minutes(1) });
    const later = item({ title: "Later", status: "played", cuedAt: minutes(2), startedAt: minutes(3), endedAt: minutes(6) });
    const b = item({ title: "B", status: "playing", startedAt: minutes(6) });
    expect(staleCues([cued, later, b])).toEqual([cued.id]);
  });

  it("only looks at songs that are still cued", () => {
    const done = item({ title: "Done", status: "played", cuedAt: minutes(0), startedAt: minutes(1) });
    const a = item({ title: "A", status: "played", startedAt: minutes(3) });
    const b = item({ title: "B", status: "playing", startedAt: minutes(6) });
    expect(staleCues([done, a, b])).toEqual([]);
  });
});
