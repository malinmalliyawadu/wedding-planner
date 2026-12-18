"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useOptimistic,
  useRef,
  useState,
  useTransition,
} from "react";
import Link from "next/link";
import { ArrowBigDown, ArrowBigUp, Check, ChevronDown, ChevronUp, Disc3, Search, SkipForward } from "lucide-react";
import { SKIP_SHUT } from "@/lib/dj-queue";
import { songAsShown } from "@/lib/profanity";
import type { DanceFloor, DanceFloorState, FloorSong } from "@/lib/public/queries";
import { songKey } from "@/lib/songs";
import type { FloorActionResult, FloorSongInput } from "./action-results";
import { MirrorBall } from "./mirror-ball";
import { Room } from "./room";
import { closeSearchSheet, openSearchSheet, SearchSheet, type QueuedState } from "./search-sheet";

/**
 * The live half of the dance floor, shared by both ways in: a household's
 * invitation link and the QR code at the venue. The page hands it where
 * to poll, where to search and the two actions, already bound to whichever
 * credential brought the guest here.
 *
 * Polls every few seconds while the page is in front of the guest - not
 * while the phone is in a pocket - and straight after each of their own
 * taps. Their taps land on screen at once (`useOptimistic`) and are
 * squared with the room when the server answers, because marquee wifi
 * makes a round trip long enough to feel.
 */

const POLL_MS = 5000;
/** Missed polls in a row before the page admits it has lost the room. */
const LOST_AFTER = 2;
const TOAST_MS = 3600;

type Connection = "live" | "lost" | "gone";

type Direction = "up" | "down";

type Patch =
  | { type: Direction; id: number; on: boolean }
  | { type: "skip"; id: number; on: boolean }
  | { type: "request"; song: FloorSongInput; tempId: number }
  | { type: "withdraw"; id: number };

/**
 * A tap, applied ahead of the server. Each is written to be harmless if
 * the server has already counted it, since a poll can land mid-flight.
 */
function applyPatch(state: DanceFloorState, patch: Patch): DanceFloorState {
  if (!state.open) return state;
  switch (patch.type) {
    case "up":
    case "down":
      return {
        ...state,
        upNext: state.upNext.map((song) =>
          song.id === patch.id && song.stage === "waiting"
            ? withVote(song, patch.type, patch.on, state.skipVotesNeeded)
            : song,
        ),
      };
    case "skip": {
      const on = state.nowPlaying;
      if (!on || on.id !== patch.id || on.votedSkip === patch.on) return state;
      return {
        ...state,
        nowPlaying: { ...on, votedSkip: patch.on, skipVotes: Math.max(0, on.skipVotes + (patch.on ? 1 : -1)) },
      };
    }
    case "withdraw": {
      const gone = state.upNext.find((song) => song.id === patch.id && song.mine && song.stage === "waiting");
      if (!gone) return state;
      return {
        ...state,
        yourWaiting: Math.max(0, state.yourWaiting - 1),
        upNext: state.upNext.filter((song) => song !== gone),
      };
    }
    case "request": {
      const key = songKey(patch.song.title, patch.song.artist);
      const listed =
        state.upNext.some((song) => songKey(song.title, song.artist) === key) ||
        (state.nowPlaying && songKey(state.nowPlaying.title, state.nowPlaying.artist) === key);
      if (listed) return state;
      return {
        ...state,
        yourWaiting: state.yourWaiting + 1,
        upNext: [
          ...state.upNext,
          {
            id: patch.tempId,
            title: patch.song.title,
            artist: patch.song.artist,
            upVotes: 1,
            downVotes: 0,
            votedUp: true,
            votedDown: false,
            mine: true,
            coverUrl: null,
            stage: "waiting",
            leaving: false,
          },
        ],
      };
    }
  }
}

/**
 * A song with your up or down vote cast or taken back. One choice with
 * three answers, as on the server: casting one takes back the other.
 */
function withVote(song: FloorSong, direction: Direction, on: boolean, votesNeeded: number): FloorSong {
  const up = direction === "up" ? on : on ? false : song.votedUp;
  const down = direction === "down" ? on : on ? false : song.votedDown;
  const upVotes = Math.max(0, song.upVotes + Number(up) - Number(song.votedUp));
  const downVotes = Math.max(0, song.downVotes + Number(down) - Number(song.votedDown));
  return {
    ...song,
    votedUp: up,
    votedDown: down,
    upVotes,
    downVotes,
    // The server's rule (`leaving`), so saving a song shows at once.
    leaving: song.stage === "waiting" && downVotes >= Math.max(1, votesNeeded) && downVotes > upVotes,
  };
}

function buzz() {
  // Android only; iOS Safari has no vibration, and that is fine.
  navigator.vibrate?.(8);
}

export function Floor({
  couple,
  initial,
  statePath,
  searchPath,
  request,
  vote,
  withdraw,
  invitationHref,
  goneHint,
}: {
  couple: { a: string; b: string };
  initial: DanceFloorState;
  statePath: string;
  searchPath: string;
  request: (song: FloorSongInput) => Promise<FloorActionResult>;
  vote: (itemId: number, kind: Direction | "skip", on: boolean) => Promise<FloorActionResult>;
  withdraw: (itemId: number) => Promise<FloorActionResult>;
  /** Back to the guest's own invitation, when they came in by it. */
  invitationHref?: string;
  /** What to do when the link stops working. */
  goneHint: string;
}) {
  const [floor, setFloor] = useState<DanceFloorState>(initial);
  const [connection, setConnection] = useState<Connection>("live");
  const [view, addPatch] = useOptimistic(floor, applyPatch);
  const [, startTransition] = useTransition();
  const [toast, setToast] = useState<ToastState>(null);
  const [flashKey, setFlashKey] = useState<string | null>(null);
  const clearFlash = useCallback(() => setFlashKey(null), []);
  const misses = useRef(0);
  /** The first poll, which is what hands a QR-code phone its cookie. */
  const firstPoll = useRef<Promise<void> | null>(null);
  const tempIds = useRef(-1);
  const sheetRef = useRef<HTMLDialogElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  const refresh = useCallback(async () => {
    try {
      const response = await fetch(statePath, { cache: "no-store" });
      if (response.status === 404) {
        setConnection("gone");
        return;
      }
      if (!response.ok) throw new Error(String(response.status));
      setFloor((await response.json()) as DanceFloorState);
      misses.current = 0;
      setConnection("live");
    } catch {
      // One dropped poll on marquee wifi is not worth a word; a few are.
      misses.current += 1;
      if (misses.current >= LOST_AFTER) setConnection((now) => (now === "gone" ? now : "lost"));
    }
  }, [statePath]);

  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    // Straight away as well as on the beat: this is also what gives a
    // phone from the QR code its cookie, before it taps anything.
    const first = setTimeout(() => {
      firstPoll.current ??= refresh();
    }, 0);
    const timer = setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("online", tick);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("online", tick);
    };
  }, [refresh]);

  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const say = useCallback((text: string, tone: "ok" | "no" = "ok") => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
    setToast({ id: Date.now(), text, tone });
    toastTimer.current = setTimeout(() => setToast(null), TOAST_MS);
  }, []);

  function run(patch: Patch, action: () => Promise<FloorActionResult>, success?: string) {
    buzz();
    startTransition(async () => {
      addPatch(patch);
      // A tap that beat the first poll would reach the server with no
      // cookie, be given one of its own, and race the poll's for which
      // the phone keeps - leaving this vote with an identity it has
      // lost. So it waits for the poll, which is long since back by the
      // time anyone has read the page.
      await (firstPoll.current ??= refresh());
      // A server action that never reaches the server rejects rather than
      // answering, and a rejection inside a transition is thrown to the
      // nearest error boundary - which would swap the whole floor for an
      // error page over one dropped packet. So a failure to get there is
      // just another "no": the optimistic tap falls away when the
      // transition ends, and the guest is told to try again.
      let result: FloorActionResult;
      try {
        result = await action();
      } catch {
        misses.current += 1;
        if (misses.current >= LOST_AFTER) setConnection((now) => (now === "gone" ? now : "lost"));
        say("Couldn't reach the DJ. Check your signal and try again.", "no");
        return;
      }
      if (!result.ok) say(result.message, "no");
      else if (result.message ?? success) say(result.message ?? success!);
      await refresh();
    });
  }

  function openSearch() {
    if (sheetRef.current && searchRef.current) openSearchSheet(sheetRef.current, searchRef.current);
  }

  function pick(song: FloorSongInput) {
    if (sheetRef.current) closeSearchSheet(sheetRef.current);
    if (!view.open) return;
    const key = songKey(song.title, song.artist);
    const on = view.nowPlaying && songKey(view.nowPlaying.title, view.nowPlaying.artist) === key;
    const listed = view.upNext.find((s) => songKey(s.title, s.artist) === key);
    setFlashKey(key);
    // Already on the list: asking again is a vote for it, which is what
    // the guest meant.
    if (on) {
      say("That one is playing right now.");
    } else if (listed) {
      if (listed.stage === "waiting" && !listed.votedUp) {
        run({ type: "up", id: listed.id, on: true }, () => vote(listed.id, "up", true), "It was already on the list - your vote is in.");
      } else {
        say(listed.stage === "next" ? "That one is playing next." : "You have already voted for that one.");
      }
    } else {
      run(
        { type: "request", song, tempId: tempIds.current-- },
        () => request(song),
        `“${songAsShown(song).title}” is on the list.`,
      );
    }
  }

  const queued = new Map<string, QueuedState>();
  if (view.open) {
    for (const song of view.upNext) {
      queued.set(songKey(song.title, song.artist), {
        stage: song.stage,
        votedUp: song.votedUp,
      });
    }
    if (view.nowPlaying) {
      queued.set(songKey(view.nowPlaying.title, view.nowPlaying.artist), { stage: "playing", votedUp: false });
    }
  }

  const live = connection === "gone" ? null : view.open ? view : null;

  return (
    <>
      <Room />

      <header className="mx-auto flex w-full max-w-[30rem] items-center justify-between gap-4 px-5 pt-[max(env(safe-area-inset-top),1rem)] pb-1">
        <h1 className="font-display text-[1.125rem] leading-none">
          {couple.a} <span className="font-amp text-[1.2em] italic">&amp;</span> {couple.b}
          <span className="sr-only">: the dance floor</span>
        </h1>
        <LiveBadge connection={connection} open={floor.open} />
      </header>

      <main
        id="main"
        className="mx-auto w-full max-w-[30rem] px-5 pb-[calc(env(safe-area-inset-bottom)+9.5rem)]"
      >
        {connection === "gone" ? (
          <Empty title="This link has stopped working" detail={goneHint} />
        ) : !floor.open ? (
          <Empty
            title="Requests open when the dancing starts"
            detail="Keep this page open - it will open by itself."
          />
        ) : (
          view.open && (
            <>
              <NowPlaying
                floor={view}
                compact={view.upNext.length > 0}
                onSkip={(id, on) => run({ type: "skip", id, on }, () => vote(id, "skip", on))}
              />
              <UpNext
                songs={view.upNext}
                flashKey={flashKey}
                onFlashed={clearFlash}
                onVote={(id, direction, on) => run({ type: direction, id, on }, () => vote(id, direction, on))}
                onWithdraw={(id) => run({ type: "withdraw", id }, () => withdraw(id))}
              />
              <HowItWorks floor={view} />
            </>
          )
        )}

        {invitationHref && (
          <p className="mt-10 text-center">
            <Link
              href={invitationHref}
              className="inline-flex min-h-11 items-center px-3 text-[0.9375rem] text-(--moon-soft) underline decoration-(--line-strong) underline-offset-4 transition-colors hover:text-(--moon)"
            >
              Back to your invitation
            </Link>
          </p>
        )}
      </main>

      {live ? (
        <RequestBar floor={live} toast={toast} onOpen={openSearch} />
      ) : (
        <Toast toast={toast} />
      )}

      <SearchSheet
        sheetRef={sheetRef}
        inputRef={searchRef}
        searchPath={searchPath}
        queued={queued}
        suggestions={view.open ? view.upNext.filter((song) => song.stage === "waiting" && !song.votedUp && !song.votedDown && !song.mine).slice(0, 5) : []}
        onPick={pick}
      />
    </>
  );
}

function LiveBadge({ connection, open }: { connection: Connection; open: boolean }) {
  const state = connection !== "live" ? "lost" : open ? "live" : "waiting";
  const label =
    connection === "gone" ? "Closed" : connection === "lost" ? "Reconnecting…" : open ? "Live" : "Waiting";
  return (
    <p role="status" className="flex items-center gap-2 text-[0.8125rem] font-medium text-(--moon-soft)">
      <span className="dance-live-dot" data-state={state} aria-hidden />
      {label}
    </p>
  );
}

function Empty({ title, detail }: { title: string; detail: string }) {
  return (
    <section className="pt-6 text-center">
      <MirrorBall className="mx-auto aspect-square w-[min(100%,34svh,18rem)]" />
      <h2 className="dance-display mt-6 text-[clamp(2.25rem,10vw,3rem)] leading-[0.95] text-balance">{title}</h2>
      <p className="mx-auto mt-3 max-w-[22rem] text-[1.0625rem] leading-relaxed text-(--moon-soft)">{detail}</p>
    </section>
  );
}

function NowPlaying({
  floor,
  compact,
  onSkip,
}: {
  floor: DanceFloor;
  /**
   * Smaller while there is a queue under it. Full size, the cover and
   * title filled a phone and pushed the list - the thing a guest came to
   * vote on - below the fold.
   */
  compact: boolean;
  onSkip: (id: number, on: boolean) => void;
}) {
  const display = compact
    ? "text-[clamp(2rem,9.5vw,2.75rem)]"
    : "text-[clamp(2.5rem,12.5vw,3.5rem)]";
  const song = floor.nowPlaying;
  // Swear words masked as on the lyrics screen: the phone is held up in
  // a room with children in it. Drawing only - matching uses `song`.
  const shown = song ? songAsShown(song) : null;
  const announced = useRef<number | null>(song?.id ?? null);
  const [announcement, setAnnouncement] = useState("");

  useEffect(() => {
    if (!song || song.id === announced.current) return;
    announced.current = song.id;
    const { title, artist } = songAsShown(song);
    setAnnouncement(`Now playing: ${title}${artist ? ` by ${artist}` : ""}`);
  }, [song]);

  return (
    <section aria-labelledby="dance-now" className="pt-5 text-center">
      <p className="sr-only" aria-live="polite">
        {announcement}
      </p>
      <div
        className={`relative mx-auto aspect-square transition-[width] duration-300 ${
          compact ? "w-[min(100%,24svh,13rem)]" : "w-[min(100%,36svh,20rem)]"
        }`}
      >
        {song?.coverUrl ? (
          // eslint-disable-next-line @next/next/no-img-element -- the catalogue's CDN; `/_next/image` is not public
          <img
            key={song.id}
            src={song.coverUrl}
            alt=""
            width={720}
            height={720}
            decoding="async"
            fetchPriority="high"
            referrerPolicy="no-referrer"
            className="dance-cover-in size-full rounded-[1.25rem] bg-(--night-raised) object-cover shadow-[0_2rem_4rem_-1.5rem_rgb(0_0_0/0.7),0_0_0_1px_rgb(255_255_255/0.06)]"
          />
        ) : (
          <MirrorBall key={song?.id ?? "none"} className="dance-cover-in size-full" />
        )}
      </div>

      {song && shown ? (
        <>
          <p
            className={`flex items-center justify-center gap-2 text-[0.875rem] font-semibold text-(--champagne) ${compact ? "mt-5" : "mt-7"}`}
          >
            <span className="dance-eq" aria-hidden>
              <span />
              <span />
              <span />
            </span>
            {song.mine ? "Your request is playing" : "Now playing"}
          </p>
          <h2
            id="dance-now"
            className={`dance-display mt-2 ${display} leading-[0.92] text-balance [overflow-wrap:anywhere]`}
          >
            {shown.title}
          </h2>
          {shown.artist && (
            <p className="mt-2.5 text-[1.0625rem] text-(--moon-soft)">{shown.artist}</p>
          )}
          <SkipVote
            voted={song.votedSkip}
            open={song.canSkip}
            votes={song.skipVotes}
            needed={song.skipVotesNeeded}
            title={shown.title}
            onToggle={() => onSkip(song.id, !song.votedSkip)}
          />
        </>
      ) : (
        <>
          <p className={`text-[0.875rem] font-semibold text-(--champagne) ${compact ? "mt-5" : "mt-7"}`}>
            Between songs
          </p>
          <h2 id="dance-now" className={`dance-display mt-2 ${display} leading-[0.92]`}>
            The DJ has the floor
          </h2>
          <p className="mt-2.5 text-[1.0625rem] text-(--moon-soft)">Ask for a song and it could be next.</p>
        </>
      )}
    </section>
  );
}

function SkipVote({
  voted,
  open,
  votes,
  needed,
  title,
  onToggle,
}: {
  voted: boolean;
  /** Skip votes are taken: djay has the next song lined up. A vote already cast can always be taken back. */
  open: boolean;
  votes: number;
  needed: number;
  title: string;
  onToggle: () => void;
}) {
  const shown = Math.min(votes, needed);
  const shut = !open && !voted;
  return (
    <div className="mt-7 flex flex-col items-center gap-3">
      <button
        type="button"
        aria-pressed={voted}
        aria-label={voted ? `Take back your vote to skip ${title}` : `Vote to skip ${title}`}
        aria-describedby={shut ? "dance-skip-shut" : undefined}
        disabled={shut}
        onClick={onToggle}
        className={`dance-press inline-flex min-h-12 items-center gap-2 rounded-full border px-6 text-[0.9375rem] font-semibold ${
          voted
            ? "cursor-pointer border-(--rose)/60 bg-(--rose)/15 text-(--rose)"
            : shut
              ? "cursor-default border-(--line) bg-transparent text-(--moon-faint)"
              : "cursor-pointer border-(--line-strong) bg-white/[0.04] text-(--moon) hover:bg-white/[0.08]"
        }`}
      >
        {voted ? <Check size={18} strokeWidth={2.25} aria-hidden /> : <SkipForward size={18} strokeWidth={2} aria-hidden />}
        {voted ? "You voted to skip" : "Vote to skip"}
        {/* Tapping again takes it back; say so, or a pressed button
            reads as a vote spent. */}
        {voted && <span className="font-normal text-(--moon-soft)">· Undo</span>}
      </button>
      {shut ? (
        <p id="dance-skip-shut" className="text-[0.8125rem] text-(--moon-faint)">
          {SKIP_SHUT}
        </p>
      ) : (
        <div className="flex items-center gap-3 text-[0.8125rem] text-(--moon-faint)">
          <Meter value={shown} max={needed} />
          <span>
            <span key={votes} className="dance-pop inline-block font-semibold text-(--moon-soft) tabular-nums">
              {shown}
            </span>{" "}
            of {needed} to skip
          </span>
        </div>
      )}
    </div>
  );
}

/** Pips while there are few enough to count at a glance, a bar beyond. */
function Meter({ value, max }: { value: number; max: number }) {
  if (max <= 10) {
    return (
      <span className="flex gap-1" aria-hidden>
        {Array.from({ length: max }, (_, i) => (
          <span
            key={i}
            className={`h-1.5 w-3.5 rounded-full transition-colors duration-300 ${i < value ? "bg-(--rose)" : "bg-white/30"}`}
          />
        ))}
      </span>
    );
  }
  return (
    <span className="h-1.5 w-28 overflow-hidden rounded-full bg-white/30" aria-hidden>
      <span
        className="block h-full origin-left rounded-full bg-(--rose) transition-transform duration-300"
        style={{ transform: `scaleX(${max === 0 ? 0 : value / max})` }}
      />
    </span>
  );
}

/** How long the list holds still after a vote, so the next tap lands where the thumb aimed. */
const HOLD_MS = 1500;

/**
 * The list, in the order it will play. When the room's votes reorder it,
 * the rows glide to their new places rather than jumping, which is most
 * of what makes the page feel live.
 */
function UpNext({
  songs: live,
  flashKey,
  onFlashed,
  onVote,
  onWithdraw,
}: {
  songs: FloorSong[];
  flashKey: string | null;
  onFlashed: () => void;
  onVote: (id: number, direction: Direction, on: boolean) => void;
  onWithdraw: (id: number) => void;
}) {
  const listRef = useRef<HTMLOListElement>(null);
  /*
   * A vote reorders the list, and a guest voting down a run of songs
   * would otherwise find the next row had slid away under their thumb
   * and vote for whatever took its place. So after a vote the rows keep
   * the order they had, for a moment after the last tap, and then glide
   * to where the room has put them. New songs join at the bottom
   * meanwhile; songs that have gone simply go.
   */
  const [held, setHeld] = useState<number[] | null>(null);
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (holdTimer.current) clearTimeout(holdTimer.current);
    },
    [],
  );
  const songs = held ? holdOrder(live, held) : live;

  function vote(id: number, direction: Direction, on: boolean) {
    setHeld((order) => order ?? songs.map((song) => song.id));
    if (holdTimer.current) clearTimeout(holdTimer.current);
    holdTimer.current = setTimeout(() => setHeld(null), HOLD_MS);
    onVote(id, direction, on);
  }
  /** Where each row sat in the layout at the last render, by song. */
  const tops = useRef(new Map<string, number>());
  const glides = useRef(new WeakMap<HTMLElement, Animation>());

  // Runs on every render, and a vote alone makes several close together
  // (the tap, the server's answer, the transition settling), with a poll
  // every few seconds on top. So it compares *layout* positions only:
  // `offsetTop` ignores transforms, where a bounding rect would catch a
  // row mid-glide, read that as a move, and start a second glide from
  // the wrong place - a bounce past the row's new slot on every vote,
  // then a phantom slide at the next poll.
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const next = new Map<string, number>();
    // The list is the rows' offset parent, so these are measured against
    // it, not the page: scrolling, or the song above changing height,
    // moves every row and is not a reorder.
    let origin: number | null = null;
    for (const row of list.querySelectorAll<HTMLElement>("[data-key]")) {
      const key = row.dataset.key!;
      const top = row.offsetTop;
      next.set(key, top);
      const before = tops.current.get(key);
      if (still || before === undefined || before === top) continue;
      // Reordered again while still gliding: carry on from where the row
      // is on screen now, rather than snapping back to where it began.
      const running = glides.current.get(row);
      let from = before - top;
      if (running?.playState === "running") {
        origin ??= list.getBoundingClientRect().top;
        from += row.getBoundingClientRect().top - origin - top;
        running.cancel();
      }
      glides.current.set(
        row,
        row.animate([{ transform: `translateY(${from}px)` }, { transform: "none" }], {
          duration: 420,
          easing: "cubic-bezier(0.22, 1, 0.36, 1)",
        }),
      );
    }
    tops.current = next;
  });

  // Brought into view as soon as the row exists, and again as the
  // keyboard finishes going away, because the viewport changing under a
  // smooth scroll cancels it. Never once the guest has touched the page,
  // and not whenever the list changes: re-scrolling on every poll and
  // every vote dragged a guest who had started scrolling back to it.
  const flash = useRef<{ key: string; shown: boolean; left: boolean } | null>(null);
  useEffect(() => {
    if (!flashKey) return;
    const state = { key: flashKey, shown: false, left: false };
    flash.current = state;
    const leave = () => {
      state.left = true;
    };
    const settle = () => {
      if (state.shown && !state.left) bringIntoView(listRef.current, state.key);
    };
    const viewport = window.visualViewport;
    window.addEventListener("touchstart", leave, { passive: true });
    window.addEventListener("wheel", leave, { passive: true });
    viewport?.addEventListener("resize", settle);
    const timer = setTimeout(onFlashed, 2400);
    return () => {
      window.removeEventListener("touchstart", leave);
      window.removeEventListener("wheel", leave);
      viewport?.removeEventListener("resize", settle);
      clearTimeout(timer);
      if (flash.current === state) flash.current = null;
    };
  }, [flashKey, onFlashed]);

  // The row can arrive a render or two after the key does.
  useEffect(() => {
    const state = flash.current;
    if (!state || state.shown || state.left) return;
    state.shown = bringIntoView(listRef.current, state.key);
  }, [flashKey, songs]);

  return (
    <section aria-labelledby="dance-next" className="mt-14">
      <div className="flex items-baseline justify-between border-b border-(--line) pb-3">
        <h2 id="dance-next" className="dance-display text-[2.25rem] leading-none">
          Up next
        </h2>
        {songs.length > 0 && (
          <p className="text-[0.875rem] text-(--moon-faint)">
            {songs.length} {songs.length === 1 ? "song" : "songs"}
          </p>
        )}
      </div>

      {songs.length === 0 ? (
        <div className="py-12 text-center">
          <p className="dance-display text-[1.75rem] leading-tight">Nothing asked for yet</p>
          <p className="mt-2 text-[1rem] text-(--moon-soft)">Be the first - tap Request a song below.</p>
        </div>
      ) : (
        <ol ref={listRef} className="relative">
          {songs.map((song, i) => {
            const key = songKey(song.title, song.artist);
            const shown = songAsShown(song);
            return (
              <li
                key={song.id < 0 ? key : song.id}
                data-key={key}
                data-flash={flashKey === key ? "" : undefined}
                // The divider is drawn inset rather than as the row's own
                // border, which would curl up into the rounded corners the
                // row needs for its "just added" glow.
                className="dance-row relative -mx-3 flex items-center gap-3.5 rounded-2xl px-3 py-3 [&:not(:last-child)]:after:absolute [&:not(:last-child)]:after:inset-x-3 [&:not(:last-child)]:after:bottom-0 [&:not(:last-child)]:after:h-px [&:not(:last-child)]:after:bg-(--line)"
              >
                <span
                  className={`dance-display w-6 shrink-0 text-center text-[1.5rem] leading-none tabular-nums ${
                    song.stage === "next" ? "text-(--champagne)" : "text-(--moon-faint)"
                  }`}
                  aria-hidden
                >
                  {i + 1}
                </span>
                <Cover url={song.coverUrl} />
                <div className="min-w-0 flex-1">
                  <p className="line-clamp-2 text-[1.0625rem] leading-snug font-semibold">{shown.title}</p>
                  {shown.artist && (
                    <p className="truncate text-[0.875rem] text-(--moon-soft)">{shown.artist}</p>
                  )}
                  {song.mine && (
                    <p className="mt-1 flex items-center gap-1.5 text-[0.75rem] font-semibold text-(--champagne)">
                      <span className="size-1.5 rounded-full bg-(--champagne)" aria-hidden />
                      Your request
                      {/* Yours alone until someone else votes for it;
                          after that it is the room's song too. */}
                      {song.stage === "waiting" && song.id > 0 && song.upVotes <= (song.votedUp ? 1 : 0) && (
                        <>
                          <span className="text-(--moon-faint)" aria-hidden>
                            ·
                          </span>
                          <button
                            type="button"
                            onClick={() => onWithdraw(song.id)}
                            aria-label={`Take back your request for ${shown.title}`}
                            className="-my-3 inline-flex min-h-11 cursor-pointer items-center font-semibold text-(--moon-soft) underline decoration-(--line-strong) underline-offset-4 hover:text-(--moon)"
                          >
                            Take it back
                          </button>
                        </>
                      )}
                    </p>
                  )}
                  {song.leaving && (
                    <p className="mt-1 text-[0.75rem] font-semibold text-(--rose)">
                      Off after this song unless voted up
                    </p>
                  )}
                </div>
                {song.stage === "next" ? (
                  <span className="flex shrink-0 items-center gap-1.5 rounded-full border border-(--champagne)/40 px-3 py-1.5 text-[0.8125rem] font-semibold text-(--champagne)">
                    <Disc3 size={15} aria-hidden />
                    Next
                  </span>
                ) : (
                  <Votes song={song} onVote={vote} />
                )}
              </li>
            );
          })}
        </ol>
      )}
    </section>
  );
}

/** `songs` in the order of `held` (ids), with anything new after, in its own order. */
function holdOrder(songs: FloorSong[], held: number[]): FloorSong[] {
  const at = new Map(held.map((id, i) => [id, i]));
  const kept = songs.filter((song) => at.has(song.id)).sort((a, b) => at.get(a.id)! - at.get(b.id)!);
  return [...kept, ...songs.filter((song) => !at.has(song.id))];
}

/**
 * Up, the song's score, down: one control, because it is one choice with
 * three answers. The score is up votes less down votes - the number the
 * list is ordered by, so reading down the list the numbers fall in order
 * and nobody has to do the sum. The tally behind it is in the buttons'
 * labels for a screen reader, and on the planner's page for the couple.
 *
 * Each half of the capsule is its own button, 44px tall, with the score
 * laid over the seam and deaf to taps. Your vote tints the capsule, its
 * arrow and the score: champagne, the colour of "you", for up; the rose
 * that skipping uses, the room's colour for moving on, for down. The
 * whole capsule, not the half: a tint stopping at the seam would cut the
 * score in two.
 *
 * Colour is never the only sign of it. The arrow you voted with turns
 * from an open chevron into a solid arrow, and the capsule's rim
 * thickens, so the difference survives a dim marquee and colour
 * blindness alike.
 */
function Votes({
  song,
  onVote,
}: {
  song: FloorSong;
  onVote: (id: number, direction: Direction, on: boolean) => void;
}) {
  const pending = song.id < 0;
  const score = song.upVotes - song.downVotes;
  const tally = `${song.upVotes} for, ${song.downVotes} against`;
  const { title } = songAsShown(song);
  const half =
    "group flex h-11 w-full cursor-pointer justify-center transition-colors duration-200 disabled:cursor-default";
  const icon = "transition-transform duration-150 ease-(--ease-out) group-active:scale-75";
  return (
    <div
      className={`relative flex w-12 shrink-0 flex-col overflow-hidden rounded-2xl transition-colors duration-200 ${
        song.votedUp
          ? "border border-(--champagne)/70 bg-(--champagne)/14 ring-1 ring-(--champagne)/70 ring-inset"
          : song.votedDown
            ? "border border-(--rose)/70 bg-(--rose)/14 ring-1 ring-(--rose)/70 ring-inset"
            : "border border-(--line-strong) bg-white/[0.04]"
      }`}
    >
      <button
        type="button"
        disabled={pending}
        aria-pressed={song.votedUp}
        aria-label={`${song.votedUp ? "Take back your vote for" : "Vote for"} ${title}. ${tally}.`}
        onClick={() => onVote(song.id, "up", !song.votedUp)}
        className={`${half} items-start pt-1.5 ${
          song.votedUp ? "text-(--champagne)" : "text-(--moon) hover:bg-white/[0.06]"
        }`}
      >
        {song.votedUp ? (
          <ArrowBigUp size={20} strokeWidth={2} fill="currentColor" aria-hidden className={icon} />
        ) : (
          <ChevronUp size={20} strokeWidth={2.5} aria-hidden className={icon} />
        )}
      </button>
      {/* Voting your own request down makes no sense: Take it back is
          the way to change your mind. The half stays, empty, so the
          score sits where it does on every other row. */}
      {song.mine ? (
        <span className="h-11" aria-hidden />
      ) : (
        <button
          type="button"
          disabled={pending}
          aria-pressed={song.votedDown}
          aria-label={`${song.votedDown ? "Take back your vote against" : "Vote against"} ${title}. ${tally}.`}
          onClick={() => onVote(song.id, "down", !song.votedDown)}
          className={`${half} items-end pb-1.5 ${
            song.votedDown ? "text-(--rose)" : "text-(--moon-soft) hover:bg-white/[0.06] hover:text-(--moon)"
          }`}
        >
          {song.votedDown ? (
            <ArrowBigDown size={20} strokeWidth={2} fill="currentColor" aria-hidden className={icon} />
          ) : (
            <ChevronDown size={20} strokeWidth={2.5} aria-hidden className={icon} />
          )}
        </button>
      )}
      <span
        aria-hidden
        className={`pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 text-center text-[0.9375rem] leading-none font-bold tabular-nums ${
          song.votedUp ? "text-(--champagne)" : song.votedDown ? "text-(--rose)" : "text-(--moon)"
        }`}
      >
        <span key={score} className="dance-pop inline-block">
          {score < 0 ? `\u2212${-score}` : score}
        </span>
      </span>
    </div>
  );
}

/**
 * An album cover from the catalogue's CDN, or the drawn ball. Decorative -
 * the title beside it says what it is - and sent with no referrer, so the
 * CDN is not told which link it was loaded from. A plain `<img>`:
 * `next/image` is banned on the public pages because `/_next/image` is
 * not public.
 */
function Cover({ url }: { url: string | null }) {
  if (!url) {
    return (
      <span className="flex size-13 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-(--night-raised)" aria-hidden>
        <MirrorBall coarse className="size-full scale-125" />
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt=""
      width={144}
      height={144}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      className="size-13 shrink-0 rounded-xl bg-(--night-raised) object-cover"
    />
  );
}

function HowItWorks({ floor }: { floor: DanceFloor }) {
  return (
    <details className="group mt-10 rounded-2xl border border-(--line) bg-(--night-raised)">
      <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 text-[0.9375rem] font-semibold [&::-webkit-details-marker]:hidden">
        How requests work
        <ChevronDown size={18} aria-hidden className="text-(--moon-faint) transition-transform duration-200 group-open:rotate-180" />
      </summary>
      <ul className="space-y-2.5 px-4 pb-4 text-[0.9375rem] leading-relaxed text-(--moon-soft)">
        <li>
          You can have {floor.maxWaiting} songs waiting at a time. Once one is up next, ask for
          another.
        </li>
        <li>The more votes up, the sooner a song plays.</li>
        <li>
          {floor.skipVotesNeeded} {floor.skipVotesNeeded === 1 ? "vote" : "votes"} against, and more
          against than for, takes a waiting song off when the next song starts - until then, votes
          up can keep it.
        </li>
        <li>
          {floor.skipVotesNeeded} {floor.skipVotesNeeded === 1 ? "vote" : "votes"} to skip moves on
          from the song playing, once the next one is lined up.
        </li>
      </ul>
    </details>
  );
}

type ToastState = { id: number; text: string; tone: "ok" | "no" } | null;

/** Centres a row of the list on screen; false when it is not there yet. */
function bringIntoView(list: HTMLElement | null, key: string): boolean {
  const row = list?.querySelector<HTMLElement>(`[data-key="${CSS.escape(key)}"]`);
  if (!row) return false;
  const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  row.scrollIntoView({ block: "center", behavior: still ? "auto" : "smooth" });
  return true;
}

/**
 * The bar at the thumb. What the floor says back to a tap is written in
 * it, under the button, rather than floated over the list: a message
 * hovering above the bar sat on top of the very rows being voted on.
 */
function RequestBar({ floor, toast, onOpen }: { floor: DanceFloor; toast: ToastState; onOpen: () => void }) {
  const full = floor.yourWaiting >= floor.maxWaiting;
  const said = toast && (
    <span
      key={toast.id}
      className={`dance-toast block font-medium ${toast.tone === "no" ? "text-(--rose)" : "text-(--champagne)"}`}
    >
      {toast.text}
    </span>
  );
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-0 z-20 bg-linear-to-t from-(--edge) from-45% to-transparent px-5 pt-12 pb-[calc(env(safe-area-inset-bottom)+0.875rem)]">
      {/* The list's own width - 30rem less its 1.25rem gutters - so the
          bar's edges line up with the rows above it. */}
      <div className="pointer-events-auto mx-auto max-w-[27.5rem]">
        {full ? (
          <div className="rounded-2xl border border-(--line-strong) bg-(--night-raised) px-4 py-3.5 text-center text-[0.9375rem] leading-snug">
            <p>You can have {floor.maxWaiting} songs waiting at a time.</p>
            <p className="text-(--moon-soft)">Once one is up next, ask for another.</p>
            {/* Search is how you vote for a song you cannot see in the
                list, so it stays to hand at the limit. */}
            <button
              type="button"
              onClick={onOpen}
              className="mt-2 inline-flex min-h-11 cursor-pointer items-center gap-2 px-3 font-semibold text-(--champagne) underline decoration-(--champagne)/40 underline-offset-4"
            >
              <Search size={16} strokeWidth={2.5} aria-hidden />
              Search to vote
            </button>
            <p role="status" aria-live="polite" className="text-[0.875rem]">
              {said}
            </p>
          </div>
        ) : (
          <>
            <button
              type="button"
              onClick={onOpen}
              className="dance-press flex h-14 w-full cursor-pointer items-center justify-center gap-2.5 rounded-full bg-(--champagne) text-[1.0625rem] font-bold text-(--on-champagne) shadow-[0_0.75rem_2rem_-0.5rem_rgb(243_217_164/0.35)] hover:brightness-105"
            >
              <Search size={20} strokeWidth={2.5} aria-hidden />
              Request a song
            </button>
            <p role="status" aria-live="polite" className="mt-2 min-h-[1.25rem] text-center text-[0.875rem] leading-snug text-(--moon-faint)">
              {said ??
                (floor.yourWaiting === 0
                  ? `Up to ${floor.maxWaiting} at a time`
                  : `${floor.yourWaiting} of your ${floor.maxWaiting} waiting`)}
            </p>
          </>
        )}
      </div>
    </div>
  );
}

/** Only for when there is no bar to write in: the floor shut or the link gone mid-tap. */
function Toast({ toast }: { toast: ToastState }) {
  return (
    <div
      role="status"
      aria-live="polite"
      className="pointer-events-none fixed inset-x-0 bottom-[calc(env(safe-area-inset-bottom)+1rem)] z-30 flex justify-center px-4"
    >
      {toast && (
        <p
          key={toast.id}
          className={`dance-toast max-w-[26rem] rounded-2xl px-4 py-3 text-center text-[0.9375rem] font-medium shadow-[0_1rem_2.5rem_-0.75rem_rgb(0_0_0/0.6)] ${
            toast.tone === "no"
              ? "border border-(--rose)/40 bg-[rgb(60_28_40/0.92)] text-(--moon)"
              : "border border-(--line-strong) bg-[rgb(46_37_57/0.92)] text-(--moon)"
          }`}
        >
          {toast.text}
        </p>
      )}
    </div>
  );
}
