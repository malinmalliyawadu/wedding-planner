"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { Check, ChevronUp, Disc3, Plus, Search, X } from "lucide-react";
import {
  MAX_SONG_TEXT,
  songKey,
  tidyTypedRequest,
  type SongSearchResponse,
  type SongSearchResult,
} from "@/lib/songs";
import { songAsShown } from "@/lib/profanity";
import type { FloorSong } from "@/lib/public/queries";
import type { FloorSongInput } from "./action-results";
import { MirrorBall } from "./mirror-ball";

/**
 * Finding a song to ask for: a full-screen sheet over the floor, opened by
 * the one big button at the bottom of it. Full screen because a phone's
 * keyboard takes half of it anyway, and the results need the rest.
 *
 * The search is the catalogue's, through this app (`searchPath`), and
 * every result says what picking it would do: add it, vote for it, or
 * nothing because it is already playing. Typing a song in is always the
 * last row, so an obscure song or a catalogue outage never blocks anyone.
 */

const DEBOUNCE_MS = 250;
const MIN_QUERY = 2;
/** How long the results must sit still before a swipe through them counts as over. */
const REST_MS = 150;

/**
 * What the catalogue said, and to which query. Keeping the query with the
 * answer is what lets the sheet tell a settled answer from one still on
 * its way: while they differ the last answer stays up, dimmed, rather
 * than the list emptying for the length of the debounce and refilling
 * above the "ask for it by name" row as it was being reached for.
 */
type Answer = {
  query: string;
  status: "ok" | "unavailable" | "slow";
  results: SongSearchResult[];
};

/** Where a song already is, from the floor's own list. */
export type QueuedState = { stage: "playing" | "next" | "waiting"; votedUp: boolean };

/** Hands the page back after `openSearchSheet`; null while the sheet is shut. */
let releasePage: (() => void) | null = null;

/**
 * Opens the sheet with the floor behind it pinned where it was.
 *
 * `overflow: hidden` on the root is not enough on iOS: raising the
 * keyboard for the search field, and dropping it again, scrolls the
 * document underneath regardless, so a guest who cancelled came back to
 * a different part of the list from the one they left. Fixing the body
 * at its own offset leaves the document nothing to scroll, and the
 * offset is handed back to the window when the sheet closes, however it
 * closes. Done before `showModal`, because that is what focuses the
 * field. Called from the tap itself, or iOS will not raise the keyboard.
 */
export function openSearchSheet(sheet: HTMLDialogElement, input: HTMLInputElement) {
  if (sheet.open) return;
  const { body } = document;
  // A pin still in place holds the real offset; the window's is 0 under it.
  const y = body.style.position === "fixed" ? -parseFloat(body.style.top) || 0 : window.scrollY;
  body.style.position = "fixed";
  body.style.top = `${-y}px`;
  body.style.insetInline = "0";
  // The document has just lost its height, but Safari can keep the old
  // scroll offset for a frame and add it to the pin's: the floor leapt a
  // screen upwards behind the sheet as it opened.
  window.scrollTo({ top: 0, behavior: "instant" });
  // Whatever the keyboard did last time is not true yet; it is measured
  // again as soon as the keyboard moves.
  sheet.style.setProperty("--sheet-top", "0px");
  sheet.style.setProperty("--sheet-hidden", "0px");
  const release = () => {
    if (releasePage !== release) return;
    releasePage = null;
    body.style.position = "";
    body.style.top = "";
    body.style.insetInline = "";
    window.scrollTo({ top: y, behavior: "instant" });
  };
  releasePage = release;
  // And for Escape, which closes it without going through here.
  sheet.addEventListener("close", release, { once: true });
  sheet.showModal();
  input.focus();
}

/**
 * Closes the sheet with the page already back where it was. The `close`
 * event comes a task later, after React has run the effects of the same
 * tap - one of which scrolls to the song just asked for, and would be
 * undone by a restore that waited for the event.
 *
 * The search field is let go of first, while it is still on screen. A
 * dialog closing over a focused field hides the field without blurring
 * it, and iOS then puts the keyboard away without ever giving the page
 * its height back: the visual viewport stayed keyboard-short, so taps on
 * the floor's fixed bar were hit-tested against the old layout and went
 * to the row behind it. "Request a song" did nothing after a request
 * until a scroll made Safari measure again, and the next sheet padded
 * its list for a keyboard that was not there.
 */
export function closeSearchSheet(sheet: HTMLDialogElement) {
  const focused = document.activeElement;
  if (focused instanceof HTMLElement && sheet.contains(focused)) focused.blur();
  releasePage?.();
  sheet.close();
}

export function SearchSheet({
  sheetRef,
  inputRef,
  searchPath,
  queued,
  suggestions,
  onPick,
}: {
  sheetRef: RefObject<HTMLDialogElement | null>;
  inputRef: RefObject<HTMLInputElement | null>;
  searchPath: string;
  queued: Map<string, QueuedState>;
  /** Songs waiting on the list without your vote, offered before anything is typed. */
  suggestions: FloorSong[];
  onPick: (song: FloorSongInput) => void;
}) {
  const [query, setQuery] = useState("");
  const [answer, setAnswer] = useState<Answer | null>(null);
  /** Bumped by "Try again", which asks for the same query once more. */
  const [attempt, setAttempt] = useState(0);
  /**
   * "Already on the list" as it stood when the sheet opened. The floor
   * re-orders that list on every poll, and rows sliding about under a
   * thumb on its way to one of them is how the wrong song gets a vote.
   */
  const [offered, setOffered] = useState<FloorSong[] | null>(null);
  const titleId = useId();
  const listRef = useRef<HTMLDivElement>(null);
  /** A finger is on the results, so a scroll there is the guest's own. */
  const dragging = useRef(false);
  /** The guest has scrolled the results since the list last came to rest. */
  const moved = useRef(false);
  const settle = useRef(0);
  useEffect(() => () => clearTimeout(settle.current), []);
  const trimmed = query.trim();

  useEffect(() => {
    if (trimmed.length < MIN_QUERY) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      let next: Answer;
      try {
        const response = await fetch(`${searchPath}?q=${encodeURIComponent(trimmed)}`, {
          signal: controller.signal,
        });
        const body = (await response.json()) as SongSearchResponse;
        next =
          "error" in body
            ? { query: trimmed, status: body.error === "slow_down" ? "slow" : "unavailable", results: [] }
            : { query: trimmed, status: "ok", results: body.results };
      } catch {
        next = { query: trimmed, status: "unavailable", results: [] };
      }
      if (!controller.signal.aborted) setAnswer(next);
    }, DEBOUNCE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [trimmed, searchPath, attempt]);

  // Keep the results clear of the keyboard. iOS shrinks the visual
  // viewport for it (and may scroll it), but the sheet must not shrink
  // with it: on iOS 26 the page stays visible past the visual viewport,
  // behind Safari's floating address pill and the see-through bar over
  // the keys, so a sheet cut to that height let the floor show through
  // underneath. It covers the whole screen instead, and pads its list by
  // however much of it the keyboard hides.
  useEffect(() => {
    const sheet = sheetRef.current;
    const viewport = window.visualViewport;
    if (!sheet || !viewport) return;
    let frame = 0;
    const fit = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        sheet.style.setProperty("--sheet-top", `${viewport.offsetTop}px`);
        const hidden = sheet.getBoundingClientRect().bottom - (viewport.offsetTop + viewport.height);
        sheet.style.setProperty("--sheet-hidden", `${Math.max(0, hidden)}px`);
        // Less padding can leave the list scrolled past its end. A fling still running when the padding goes keeps its own idea
        // of the end and overrides this, so the list's scroll handler
        // clamps again once it settles.
        clampScroll(listRef.current);
      });
    };
    fit();
    viewport.addEventListener("resize", fit);
    viewport.addEventListener("scroll", fit);
    return () => {
      cancelAnimationFrame(frame);
      viewport.removeEventListener("resize", fit);
      viewport.removeEventListener("scroll", fit);
    };
  }, [sheetRef]);

  // Only the results move. With the keyboard up, iOS lets the document
  // scroll by about the keyboard's height whatever the page's own height,
  // pinned body or `overflow: hidden`, and a drag the list does not take
  // goes there and pans the visual viewport: the sheet slid about under
  // the finger, a frame behind it. That is a drag anywhere but the list -
  // the search bar, the empty state, the strip above the sheet - or on a
  // list too short to scroll. Overscroll at the list's own ends is kept in
  // by `overscroll-contain`, and is left to it: judging a drag by the way
  // it is going refuses the few pixels of wobble a thumb starts with, and
  // a refused start is a scroll that never happens. Listened for on the
  // whole document rather than the sheet, because a touch anywhere can
  // start that pan.
  //
  // Some gestures still get through - iOS hands a drag to the document
  // before any touchmove can be refused, now and then, after a pull at the
  // top of the list - and a panned document is a trap: the sheet follows
  // it up and shortens, and iOS keeps giving the next drags to the
  // document rather than the list, so the list will not scroll at all. So
  // once every finger is off the glass and nothing has moved for a moment,
  // a document found panned is put back. Never during a gesture, or on
  // every scroll event, where putting it back fights iOS for the same
  // pixels and the sheet shudders.
  useEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    const hold = (event: TouchEvent) => {
      if (!sheet.open || !event.cancelable) return;
      const list = listRef.current;
      const inList = list && event.target instanceof Node && list.contains(event.target);
      const scrolls = list && (list.scrollHeight > list.clientHeight || list.scrollTop > 0);
      if (!inList || !scrolls) event.preventDefault();
    };
    const viewport = window.visualViewport;
    let fingers = 0;
    let timer = 0;
    const settleSoon = () => {
      clearTimeout(timer);
      if (fingers > 0) return;
      timer = window.setTimeout(() => {
        const panned = window.scrollY !== 0 || (viewport?.offsetTop ?? 0) !== 0;
        if (sheet.open && fingers === 0 && panned) window.scrollTo({ top: 0, behavior: "instant" });
      }, REST_MS);
    };
    const touches = (event: TouchEvent) => {
      fingers = event.touches.length;
      settleSoon();
    };
    const options = { passive: true, capture: true } as const;
    document.addEventListener("touchmove", hold, { passive: false, capture: true });
    for (const type of ["touchstart", "touchend", "touchcancel"] as const) {
      document.addEventListener(type, touches, options);
    }
    // The keyboard coming and going pans it too, with no finger down.
    window.addEventListener("scroll", settleSoon, { passive: true });
    viewport?.addEventListener("scroll", settleSoon);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("touchmove", hold, { capture: true });
      for (const type of ["touchstart", "touchend", "touchcancel"] as const) {
        document.removeEventListener(type, touches, { capture: true });
      }
      window.removeEventListener("scroll", settleSoon);
      viewport?.removeEventListener("scroll", settleSoon);
    };
  }, [sheetRef]);

  // Start clean every time it is opened.
  useEffect(() => {
    const sheet = sheetRef.current;
    if (!sheet) return;
    const reset = () => {
      setQuery("");
      setAnswer(null);
      setOffered(null);
      moved.current = false;
    };
    sheet.addEventListener("close", reset);
    return () => sheet.removeEventListener("close", reset);
  }, [sheetRef]);

  /**
   * Once nothing has moved the list for a moment and no finger is on it:
   * put the keyboard away if the guest swiped, and pull back a list left
   * past its end. A finger resting on the list is not rest.
   */
  function restSoon(list: HTMLElement) {
    clearTimeout(settle.current);
    settle.current = window.setTimeout(() => {
      if (dragging.current) return;
      if (moved.current && document.activeElement === inputRef.current) inputRef.current?.blur();
      moved.current = false;
      clampScroll(list);
    }, REST_MS);
  }

  const searching = trimmed.length >= MIN_QUERY;
  const settled = searching && answer?.query === trimmed;
  const pending = searching && !settled;
  /** The answer on screen: this query's, or the last one's while this one is on its way. */
  const results = answer?.results ?? [];
  const placeholder = pending && results.length === 0;
  const message = !settled
    ? null
    : answer?.status === "unavailable"
      ? "The music catalogue is not answering right now. You can still ask for it by name."
      : answer?.status === "slow"
        ? "That was a lot of searching - give it a moment."
        : results.length === 0
          ? `No matches for “${trimmed}”.`
          : null;
  const canRetry = settled && answer?.status !== "ok";
  const suggested = (offered ?? suggestions).filter(
    (song) => queued.get(songKey(song.title, song.artist))?.stage === "waiting",
  );

  return (
    <dialog
      ref={sheetRef}
      aria-labelledby={titleId}
      className="dance-sheet m-0 max-h-none w-full max-w-none overflow-hidden p-0 text-(--moon) sm:mx-auto sm:max-w-[32rem] sm:border-x sm:border-(--line)"
      onClick={(event) => {
        // A tap on the backdrop, where the sheet does not cover the screen.
        if (event.target === event.currentTarget) closeSearchSheet(event.currentTarget);
      }}
    >
      <div className="flex h-full flex-col">
        <div className="flex items-center gap-2 border-b border-(--line) px-4 pt-[max(env(safe-area-inset-top),0.875rem)] pb-3">
          <h2 id={titleId} className="sr-only">
            Request a song
          </h2>
          <label className="relative flex min-w-0 flex-1 items-center">
            <span className="sr-only">Search for a song or an artist</span>
            <Search size={20} aria-hidden className="pointer-events-none absolute left-4 text-(--moon-faint)" />
            <input
              ref={inputRef}
              type="search"
              autoComplete="off"
              autoCorrect="off"
              autoCapitalize="words"
              spellCheck={false}
              enterKeyHint="search"
              maxLength={MAX_SONG_TEXT}
              value={query}
              onFocus={() => {
                setOffered((now) => now ?? suggestions);
                // Back to typing: a swipe just before is no reason to drop
                // the keyboard the guest has asked for again.
                moved.current = false;
              }}
              onChange={(event) => {
                setQuery(event.target.value);
                // A new search starts from nothing, not dimmed under the last one.
                if (event.target.value.trim().length < MIN_QUERY) setAnswer(null);
              }}
              onKeyDown={(event) => {
                // Enter puts a phone's keyboard away so the results can be
                // seen. With a real keyboard it would only lose your place.
                if (event.key === "Enter" && window.matchMedia("(pointer: coarse)").matches) {
                  event.currentTarget.blur();
                }
              }}
              placeholder="Song or artist"
              className="h-12 w-full appearance-none rounded-full border border-(--line-strong) bg-(--night-raised) pr-11 pl-12 text-[1.0625rem] text-(--moon) placeholder:text-(--moon-faint) focus:border-(--champagne)/60 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button
                type="button"
                aria-label="Clear the search"
                onClick={() => {
                  setQuery("");
                  setAnswer(null);
                  inputRef.current?.focus();
                }}
                className="absolute right-1 flex size-10 cursor-pointer items-center justify-center rounded-full text-(--moon-soft) hover:text-(--moon)"
              >
                <X size={18} aria-hidden />
              </button>
            )}
          </label>
          <button
            type="button"
            onClick={() => {
              if (sheetRef.current) closeSearchSheet(sheetRef.current);
            }}
            className="min-h-12 shrink-0 cursor-pointer px-2 text-[1rem] font-semibold text-(--champagne)"
          >
            Cancel
          </button>
        </div>

        <div
          ref={listRef}
          // A swipe through the results puts the keyboard away, as every
          // music app does, so the whole list can be seen - but only once
          // the swipe is over and the list has come to rest. Putting it
          // away mid-drag, as this once did on the first scroll event,
          // made iOS give up the drag as the keyboard went: on a phone the
          // list stopped following the finger and the sheet slid with the
          // viewport instead. Only a swipe the guest made counts: a tap's
          // wobble does not scroll the list, and the keyboard dropping
          // mid-tap would move the rows out from under it.
          onTouchStart={() => {
            dragging.current = true;
            clearTimeout(settle.current);
          }}
          onTouchEnd={(event) => {
            dragging.current = false;
            restSoon(event.currentTarget);
          }}
          onTouchCancel={(event) => {
            dragging.current = false;
            restSoon(event.currentTarget);
          }}
          onScroll={(event) => {
            if (dragging.current) moved.current = true;
            restSoon(event.currentTarget);
          }}
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-[calc(max(var(--sheet-hidden,0px),env(safe-area-inset-bottom))+1.5rem)]"
        >
          {!searching ? (
            <>
              <div className="px-6 pt-14 text-center">
                <p className="dance-display text-[2rem] leading-tight">What should they play?</p>
                <p className="mx-auto mt-2 max-w-[20rem] text-[1rem] leading-relaxed text-(--moon-soft)">
                  Search by title or artist. Picking a song puts it on the list with your vote.
                </p>
              </div>
              {/* Search is half of voting: a guest who opened it to find
                  a song may as well back one already asked for. */}
              {suggested.length > 0 && (
                <section aria-labelledby={`${titleId}-list`} className="mt-10">
                  <h3 id={`${titleId}-list`} className="px-5 pb-1 text-[0.8125rem] font-semibold text-(--moon-faint)">
                    Already on the list
                  </h3>
                  <ul>
                    {suggested.map((song) => (
                      <li key={song.id}>
                        <ResultRow
                          // Already on the list, so already on every phone in
                          // the room: masked as it is there. A search result
                          // is the guest's own and is not.
                          match={{ ...songAsShown(song), album: null, artwork: song.coverUrl }}
                          where={queued.get(songKey(song.title, song.artist))}
                          listed
                          onPick={() => onPick({ title: song.title, artist: song.artist, externalId: null })}
                        />
                      </li>
                    ))}
                  </ul>
                </section>
              )}
            </>
          ) : (
            <>
              {placeholder ? (
                <Skeletons />
              ) : (
                <ul
                  aria-busy={pending}
                  className={`pt-1 transition-opacity duration-200 ${pending ? "opacity-60" : ""}`}
                >
                  {results.map((match) => (
                    <li key={match.externalId}>
                      <ResultRow
                        match={match}
                        where={queued.get(songKey(match.title, match.artist))}
                        onPick={() =>
                          onPick({ title: match.title, artist: match.artist, externalId: match.externalId })
                        }
                      />
                    </li>
                  ))}
                </ul>
              )}

              {message && (
                <p role="status" className="px-5 pt-4 pb-1 text-[0.9375rem] text-(--moon-soft)">
                  {message}{" "}
                  {canRetry && (
                    <button
                      type="button"
                      onClick={() => {
                        setAnswer(null);
                        setAttempt((n) => n + 1);
                      }}
                      className="inline-flex min-h-11 cursor-pointer items-center font-semibold text-(--champagne) underline decoration-(--champagne)/40 underline-offset-4"
                    >
                      Try again
                    </button>
                  )}
                </p>
              )}

              {!placeholder ? (
                <button
                  type="button"
                  onClick={() => onPick({ ...tidyTypedRequest(trimmed), externalId: null })}
                  className="mt-2 flex w-full cursor-pointer items-center gap-3.5 px-5 py-3 text-left transition-colors hover:bg-white/[0.04] active:bg-white/[0.06]"
                >
                  <span className="flex size-12 shrink-0 items-center justify-center rounded-xl border border-dashed border-(--line-strong) text-(--moon-soft)" aria-hidden>
                    <Plus size={20} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[0.875rem] text-(--moon-soft)">Not listed?</span>
                    <span className="line-clamp-2 text-[1rem] font-semibold [overflow-wrap:anywhere]">
                      Ask for “{trimmed}” by name
                    </span>
                  </span>
                </button>
              ) : null}
            </>
          )}
        </div>
      </div>
    </dialog>
  );
}

/**
 * Pull a list scrolled past its end back to it. Less padding (the keyboard
 * going away) can leave it there, and WebKit does not clamp it itself:
 * after a swipe put the keyboard away, the first results sat above the
 * top of the sheet, out of reach, over an empty screen.
 */
function clampScroll(list: HTMLElement | null) {
  if (!list) return;
  const end = Math.max(0, list.scrollHeight - list.clientHeight);
  if (list.scrollTop > end) list.scrollTop = end;
}

function ResultRow({
  match,
  where,
  listed = false,
  onPick,
}: {
  match: Pick<SongSearchResult, "title" | "album" | "artwork"> & { artist: string | null };
  where: QueuedState | undefined;
  /** Shown under "Already on the list", where saying so again is noise. */
  listed?: boolean;
  onPick: () => void;
}) {
  /*
   * Three looks for three kinds of answer. Add is a quiet champagne
   * outline - a list of eight solid champagne pills shouted over the
   * songs they sat beside. Vote is filled, because it is the different
   * thing: the song is already here. Everything else is a plain status.
   */
  const action = !where
    ? { label: "Add", icon: <Plus size={16} strokeWidth={2.5} />, look: "add" }
    : where.stage === "playing"
      ? { label: "Playing", icon: <span className="dance-eq" aria-hidden><span /><span /><span /></span>, look: "status" }
      : where.stage === "next"
        ? { label: "Next", icon: <Disc3 size={16} />, look: "status" }
        : where.votedUp
          ? { label: "Voted", icon: <Check size={16} strokeWidth={2.5} />, look: "status" }
          : { label: "Vote", icon: <ChevronUp size={16} strokeWidth={2.5} />, look: "vote" };
  const subline = [match.artist, match.album && match.album !== match.title ? match.album : null]
    .filter(Boolean)
    .join(" · ");
  const description = !where
    ? "Add it to the list"
    : where.stage === "playing"
      ? "Playing now"
      : where.stage === "next"
        ? "Playing next"
        : where.votedUp
          ? "On the list, with your vote"
          : "On the list - picking it adds your vote";

  return (
    <button
      type="button"
      onClick={onPick}
      aria-label={`${match.title}${match.artist ? `, ${match.artist}` : ""}. ${description}.`}
      className="flex w-full cursor-pointer items-center gap-3.5 px-5 py-2.5 text-left transition-colors hover:bg-white/[0.04] active:bg-white/[0.06]"
    >
      {match.artwork ? (
        // The catalogue's cover, from its CDN. `next/image` is banned on
        // public pages: `/_next/image` is not public, by design.
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={match.artwork}
          alt=""
          width={48}
          height={48}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="size-12 shrink-0 rounded-xl bg-(--night-raised) object-cover"
        />
      ) : (
        <span aria-hidden className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-(--night-raised)">
          <MirrorBall coarse className="size-full scale-125" />
        </span>
      )}
      <span className="min-w-0 flex-1">
        {/* Two lines, and the album beside the artist: versions of a
            song differ at the end of the title - "(Live)", "(2011
            Remaster)" - which is exactly what a single line cut off. */}
        <span className="line-clamp-2 text-[1rem] leading-snug font-semibold">{match.title}</span>
        {subline && <span className="block truncate text-[0.875rem] text-(--moon-soft)">{subline}</span>}
        {action.look === "vote" && !listed && (
          <span className="block text-[0.8125rem] font-semibold text-(--champagne)">On the list</span>
        )}
      </span>
      <span
        aria-hidden
        className={`flex h-9 shrink-0 items-center gap-1 rounded-full px-3 text-[0.8125rem] font-bold ${
          action.look === "vote"
            ? "bg-(--champagne) text-(--on-champagne)"
            : action.look === "add"
              ? "border border-(--champagne)/45 text-(--champagne)"
              : "border border-(--line-strong) text-(--moon-soft)"
        }`}
      >
        {action.icon}
        {action.label}
      </span>
    </button>
  );
}

function Skeletons() {
  return (
    <ul aria-hidden className="pt-1">
      {[72, 56, 64, 48, 60].map((width, i) => (
        <li key={i} className="flex items-center gap-3.5 px-5 py-2.5">
          <span className="dance-skeleton size-12 shrink-0 rounded-xl" />
          <span className="flex-1 space-y-2">
            <span className="dance-skeleton block h-3.5 rounded-full" style={{ width: `${width}%` }} />
            <span className="dance-skeleton block h-3 w-1/3 rounded-full" />
          </span>
        </li>
      ))}
    </ul>
  );
}
