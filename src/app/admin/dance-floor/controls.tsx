"use client";

import {
  useActionState,
  useEffect,
  useOptimistic,
  useRef,
  useState,
  useTransition,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { useRouter } from "next/navigation";
import { Check, ChevronRight, Copy, Disc3, Download, Lock, Minus, Plus, QrCode, RefreshCw } from "lucide-react";
import { Confirm } from "@/components/confirm";
import { Slider } from "@/components/slider";
import { Button, Field, IconButton, inputClass } from "@/components/ui";
import { idleResult, type ActionResult } from "@/lib/action-result";
import {
  BACKDROPS,
  BACKDROP_INFO,
  BACKDROP_LOOKS,
  LOOK_REFS,
  MIN_ALBUM_PHOTOS,
  backdropOf,
  isLeftOut,
  isLookRef,
  leavesAutoNothing,
  looksOf,
  splitLook,
  withLeftOut,
  type AutoExclusion,
  type Backdrop,
  type BackdropChoice,
  type LookInfo,
  type LookRef,
} from "@/lib/dj-backdrops";
import { FLOOR_ACCESS, type FloorAccess } from "@/lib/dj-queue";
import { MOVEMENT_DEFAULT_PERCENT, MOVEMENT_MAX_PERCENT, SOUND_DELAY_MAX_MS, SOUND_DELAY_MIN_MS } from "@/lib/dj-screen";
import {
  addSong,
  fireEffect,
  importFromReplyCards,
  newShareCode,
  setFloorAccess,
  setOnAir,
  setAutoExcluded,
  setBeatTest,
  setScreenBackdrop,
  setScreenMovement,
  setSkipVotesNeeded,
  setSoundDelay,
  skipOrRemove,
} from "./actions";

/**
 * Keeps the page current on the night: the queue moves every time a guest
 * votes or the bridge reports, and this is the screen the two of you
 * glance at between dances.
 */
export function AutoRefresh({ everyMs = 5000 }: { everyMs?: number }) {
  const router = useRouter();
  useEffect(() => {
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") router.refresh();
    }, everyMs);
    return () => clearInterval(timer);
  }, [router, everyMs]);
  return null;
}

const ACCESS: Record<
  FloorAccess,
  { label: string; heading: string; body: string; icon: typeof Lock; tone: string; iconTone: string }
> = {
  closed: {
    label: "Closed",
    heading: "Requests are closed",
    body: "Invitations hide the link, and the QR code says requests open later. The bridge still plays what is already on the list.",
    icon: Lock,
    tone: "border-hairline-strong bg-card",
    iconTone: "text-ink-faint",
  },
  venue: {
    label: "Venue only",
    heading: "Open at the venue",
    body: "The QR code takes requests and votes, even while the invitation site is unpublished. Invitations still hide the link.",
    icon: QrCode,
    tone: "border-brass/30 bg-brass-tint/50",
    iconTone: "text-brass",
  },
  everyone: {
    label: "Everyone",
    heading: "Open to everyone",
    body: "Every invitation shows a “Request a song” link, and guests can add and vote - from it or from the venue QR code.",
    icon: Disc3,
    tone: "border-fern/30 bg-fern-tint/50",
    iconTone: "text-fern",
  },
};

/**
 * Who the floor takes requests from. Three settings rather than a toggle,
 * so the QR code can open on its own: the floor runs for the room, or is
 * tried on a phone, while every invitation link still hides it. A radio
 * group by the APG pattern - arrows move and choose, Tab leaves.
 */
export function AccessSwitch({ access }: { access: FloorAccess }) {
  const [shown, setShown] = useOptimistic(access);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const current = ACCESS[shown];
  const Icon = current.icon;

  function choose(next: FloorAccess) {
    if (next === shown) return;
    setError(null);
    startTransition(async () => {
      setShown(next);
      const result = await setFloorAccess(next);
      if (result.status === "error") setError(result.message);
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step =
      event.key === "ArrowRight" || event.key === "ArrowDown"
        ? 1
        : event.key === "ArrowLeft" || event.key === "ArrowUp"
          ? -1
          : 0;
    if (step === 0) return;
    event.preventDefault();
    const index = FLOOR_ACCESS.indexOf(shown);
    const next = FLOOR_ACCESS[(index + step + FLOOR_ACCESS.length) % FLOOR_ACCESS.length];
    choose(next);
    event.currentTarget.querySelector<HTMLElement>(`[data-access="${next}"]`)?.focus();
  }

  return (
    <div className={`rounded-lg border p-5 transition-colors duration-150 ${current.tone}`}>
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <Icon className={`mt-0.5 size-5 shrink-0 ${current.iconTone}`} aria-hidden />
          <div>
            <p id="floor-access-heading" className="font-medium text-ink">
              {current.heading}
            </p>
            <p className="mt-0.5 max-w-xl text-sm text-ink-soft">{current.body}</p>
          </div>
        </div>
        <div
          role="radiogroup"
          aria-label="Who can ask for songs"
          aria-describedby="floor-access-heading"
          aria-busy={pending}
          onKeyDown={onKeyDown}
          className="inline-flex shrink-0 self-start rounded-md border border-hairline-strong bg-card p-0.5 sm:self-auto"
        >
          {FLOOR_ACCESS.map((option) => {
            const checked = option === shown;
            return (
              <button
                key={option}
                type="button"
                role="radio"
                aria-checked={checked}
                tabIndex={checked ? 0 : -1}
                data-access={option}
                onClick={() => choose(option)}
                className={`rounded-[5px] px-3 py-1.5 text-xs font-medium whitespace-nowrap transition-colors duration-150 pointer-coarse:min-h-11 pointer-coarse:text-sm ${
                  checked ? "bg-ink text-paper" : "text-ink-soft hover:text-ink"
                }`}
              >
                {ACCESS[option].label}
              </button>
            );
          })}
        </div>
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-madder">
          {error}
        </p>
      )}
    </div>
  );
}

const AUTO = {
  label: "Auto",
  description:
    "A new one each song, from those ticked below: calm under a slow song, lively under a fast one, and the starfield between songs.",
};

const PICKER_OPTIONS: readonly ("auto" | Backdrop)[] = ["auto", ...BACKDROPS];

/** Which card a choice ticks: a look ticks its backdrop's. */
const cardOf = (choice: BackdropChoice): "auto" | Backdrop =>
  choice === "auto" ? "auto" : isLookRef(choice) ? backdropOf(choice) : choice;

/**
 * What moves behind the words on the lyrics screen. The screen asks every
 * couple of seconds, so a change here reaches the projector almost at
 * once - and on Auto it changes with the song. A radio group by the APG
 * pattern, like the access switch: arrows move and choose, Tab leaves.
 * A backdrop with looks gets a second group under the cards, for a new
 * look each song or one of them every time.
 */
export function BackdropPicker({
  backdrop,
  autoExcluded,
}: {
  backdrop: BackdropChoice;
  autoExcluded: AutoExclusion[];
}) {
  const [shown, setShown] = useOptimistic(backdrop);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [excluded, setExcluded] = useOptimistic(autoExcluded);
  const [poolPending, startPoolTransition] = useTransition();
  const [poolError, setPoolError] = useState<string | null>(null);
  const card = cardOf(shown);

  function savePool(next: AutoExclusion[]) {
    setPoolError(null);
    startPoolTransition(async () => {
      setExcluded(next);
      const result = await setAutoExcluded(next);
      if (result.status === "error") setPoolError(result.message);
    });
  }

  function choose(next: BackdropChoice) {
    if (next === shown) return;
    setError(null);
    startTransition(async () => {
      setShown(next);
      const result = await setScreenBackdrop(next);
      if (result.status === "error") setError(result.message);
    });
  }

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = arrowStep(event.key);
    if (step === 0) return;
    event.preventDefault();
    const index = PICKER_OPTIONS.indexOf(card);
    const next = PICKER_OPTIONS[(index + step + PICKER_OPTIONS.length) % PICKER_OPTIONS.length];
    choose(next);
    event.currentTarget.querySelector<HTMLElement>(`[data-backdrop="${next}"]`)?.focus();
  }

  return (
    <div>
      <div
        role="radiogroup"
        aria-label="Lyrics screen backdrop"
        aria-busy={pending}
        onKeyDown={onKeyDown}
        className="grid grid-cols-2 gap-2 lg:grid-cols-4"
      >
        {PICKER_OPTIONS.map((option) => {
          const checked = option === card;
          const info = option === "auto" ? AUTO : BACKDROP_INFO[option];
          const skipped = option !== "auto" && excluded.includes(option);
          const looks = option === "auto" ? 1 : BACKDROP_LOOKS[option].length;
          return (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={checked ? 0 : -1}
              data-backdrop={option}
              onClick={() => (checked ? undefined : choose(option))}
              className={`flex min-w-0 flex-col items-start gap-1 rounded-md border px-3 py-2.5 text-left transition-colors duration-150 sm:px-3.5 sm:py-3 ${
                option === "auto" ? "col-span-2 lg:col-span-1" : ""
              } ${
                checked
                  ? "border-brass/50 bg-brass-tint/60"
                  : "border-hairline bg-card hover:border-hairline-strong"
              }`}
            >
              <span className="flex w-full items-center justify-between gap-2 text-sm font-medium text-ink">
                {info.label}
                {checked && <Check className="size-4 shrink-0 text-brass" aria-hidden />}
              </span>
              <span
                className={`text-xs leading-snug text-ink-soft ${option === "auto" ? "" : "line-clamp-4 sm:line-clamp-none"}`}
              >
                {info.description}
              </span>
              {(looks > 1 || skipped) && (
                <span className="eyebrow mt-auto flex flex-wrap gap-x-2 pt-1 text-[0.625rem] text-ink-faint">
                  {looks > 1 && (
                    <span>
                      {checked && isLookRef(shown) ? (
                        splitLook(shown).look.label
                      ) : (
                        <span className="figures">{looks}</span>
                      )}{" "}
                      {checked && isLookRef(shown) ? "look" : "looks"}
                    </span>
                  )}
                  {skipped && <span>Not in Auto</span>}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {error && (
        <p role="alert" className="mt-3 text-sm text-madder">
          {error}
        </p>
      )}
      {card !== "auto" && BACKDROP_LOOKS[card].length > 1 && (
        <LookPicker backdrop={card} shown={shown} pending={pending} onChoose={choose} />
      )}
      <AutoPool excluded={excluded} pending={poolPending} error={poolError} onChange={savePool} />
    </div>
  );
}

/** -1, 1 or 0 for a key in an APG radio group: arrows either way move, anything else is not ours. */
function arrowStep(key: string): number {
  return key === "ArrowRight" || key === "ArrowDown" ? 1 : key === "ArrowLeft" || key === "ArrowUp" ? -1 : 0;
}

/** A look's mood, said where it differs from its backdrop's - the one thing a look's name may not tell you. */
function moodNote(backdrop: Backdrop, look: LookInfo): string | null {
  if (look.mood === BACKDROP_INFO[backdrop].mood) return null;
  return look.mood === "calm" ? "slow songs" : look.mood === "lively" ? "fast songs" : "any song";
}

/**
 * The chosen backdrop's looks: a new one each song, or one of them
 * every time. The room's look is the backdrop as the screen has always
 * drawn it; the rest are React Bits' presets, in their own colours.
 */
function LookPicker({
  backdrop,
  shown,
  pending,
  onChoose,
}: {
  backdrop: Backdrop;
  shown: BackdropChoice;
  pending: boolean;
  onChoose: (next: BackdropChoice) => void;
}) {
  const options: BackdropChoice[] = [backdrop, ...looksOf(backdrop)];
  const label = BACKDROP_INFO[backdrop].label;

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const step = arrowStep(event.key);
    if (step === 0) return;
    event.preventDefault();
    const index = options.indexOf(shown);
    const next = options[(index + step + options.length) % options.length];
    onChoose(next);
    event.currentTarget.querySelector<HTMLElement>(`[data-look="${next}"]`)?.focus();
  }

  return (
    <div className="mt-4 rounded-lg border border-hairline bg-card p-5">
      <p id="look-picker-label" className="text-sm font-medium text-ink">
        Looks for {label}
      </p>
      <p className="mt-1 max-w-prose text-sm text-ink-soft">
        Room is how the screen has always drawn it, in the room&rsquo;s own lights. The rest are React Bits&rsquo;
        presets, in their own colours.
      </p>
      <div
        role="radiogroup"
        aria-labelledby="look-picker-label"
        aria-busy={pending}
        onKeyDown={onKeyDown}
        className="mt-4 flex flex-wrap gap-2"
      >
        {options.map((option) => {
          const checked = option === shown;
          const look = isLookRef(option) ? splitLook(option).look : null;
          const note = look ? moodNote(backdrop, look) : null;
          return (
            <button
              key={option}
              type="button"
              role="radio"
              aria-checked={checked}
              tabIndex={checked ? 0 : -1}
              data-look={option}
              onClick={() => onChoose(option)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors duration-150 pointer-coarse:min-h-11 pointer-coarse:text-base ${
                checked
                  ? "border-brass/50 bg-brass-tint/60 text-ink"
                  : "border-hairline bg-card text-ink-soft hover:border-hairline-strong hover:text-ink"
              }`}
            >
              {checked && <Check className="size-3.5 shrink-0 text-brass" aria-hidden />}
              {look ? look.label : "A new one each song"}
              {note && <span className="text-xs text-ink-faint">{note}</span>}
            </button>
          );
        })}
      </div>
    </div>
  );
}

const MOOD_GROUPS = [
  { mood: "lively", label: "Fast songs" },
  { mood: "calm", label: "Slow songs" },
  { mood: "any", label: "Any song" },
] as const;

/** A tick, round like the chips it sits in: on, off, or partly on. */
function Tick({ state }: { state: boolean | "mixed" }) {
  return (
    <span
      aria-hidden
      className={`grid size-4 place-items-center rounded-full border transition-colors duration-150 ${
        state === true
          ? "border-brass bg-brass text-card"
          : state === "mixed"
            ? "border-brass text-brass"
            : "border-ink-faint/50"
      }`}
    >
      {state === true && <Check className="size-3" strokeWidth={3} />}
      {state === "mixed" && <Minus className="size-3" strokeWidth={3} />}
    </span>
  );
}

function chipClass(on: boolean, refused: boolean): string {
  return `inline-flex items-center gap-1.5 rounded-full border py-1.5 pr-3 pl-2 text-sm transition-colors duration-150 pointer-coarse:min-h-11 pointer-coarse:text-base ${
    on
      ? "border-brass/50 bg-brass-tint/60 text-ink"
      : "border-hairline bg-card text-ink-faint hover:border-hairline-strong hover:text-ink-soft"
  } ${refused ? "cursor-not-allowed" : ""}`;
}

/**
 * What Auto may choose from, grouped the way Auto chooses: lively
 * backdrops under fast songs, calm ones under slow songs, and the
 * starfield and the photo wall under anything. A tick per backdrop
 * rather than a list of switches, because the question is "which of
 * these", asked of more than thirty; a backdrop with some of its looks
 * left out is partly ticked. The looks themselves, nearly two hundred
 * of them, wait behind a disclosure, because most nights nobody needs
 * them one by one.
 * Nothing can be unticked that would leave Auto nothing to show.
 */
function AutoPool({
  excluded,
  pending,
  error,
  onChange,
}: {
  excluded: AutoExclusion[];
  pending: boolean;
  error: string | null;
  onChange: (next: AutoExclusion[]) => void;
}) {
  const included = LOOK_REFS.filter((ref) => !isLeftOut(ref, excluded)).length;

  /** The list with `target` put in or left out, or null when that would leave Auto nothing. */
  function after(target: AutoExclusion, leftOut: boolean): AutoExclusion[] | null {
    const next = withLeftOut(excluded, target, leftOut);
    return leavesAutoNothing(next) ? null : next;
  }

  function backdropState(backdrop: Backdrop): boolean | "mixed" {
    const on = looksOf(backdrop).filter((ref) => !isLeftOut(ref, excluded)).length;
    return on === 0 ? false : on === BACKDROP_LOOKS[backdrop].length ? true : "mixed";
  }

  return (
    <div className="mt-4 rounded-lg border border-hairline bg-card p-5" aria-busy={pending}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2">
        <div className="min-w-0 max-w-prose">
          <p id="auto-pool-label" className="text-sm font-medium text-ink">
            Auto chooses from
          </p>
          <p className="mt-1 text-sm text-ink-soft">
            Untick any you would rather Auto never picked. You can still choose one yourself above. If every one a
            song&rsquo;s tempo suits is unticked, Auto picks from the rest.
          </p>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <span className="figures text-ink-soft">
            {included} of {LOOK_REFS.length} looks
          </span>
          <Button size="sm" variant="ghost" disabled={excluded.length === 0} onClick={() => onChange([])}>
            Tick all
          </Button>
        </div>
      </div>
      <div className="mt-4 flex flex-col gap-4" role="group" aria-labelledby="auto-pool-label">
        {MOOD_GROUPS.map(({ mood, label }) => {
          const members = BACKDROPS.filter((backdrop) => BACKDROP_INFO[backdrop].mood === mood);
          return (
            <fieldset key={mood}>
              <legend className="eyebrow mb-2 text-ink-faint">{label}</legend>
              <div className="flex flex-wrap gap-2">
                {members.map((backdrop) => {
                  const state = backdropState(backdrop);
                  // A partly ticked backdrop ticks fully; a ticked one unticks.
                  const next = after(backdrop, state === true);
                  const looks = BACKDROP_LOOKS[backdrop].length;
                  const on = looksOf(backdrop).filter((ref) => !isLeftOut(ref, excluded)).length;
                  return (
                    <button
                      key={backdrop}
                      type="button"
                      role="checkbox"
                      aria-checked={state}
                      aria-disabled={next === null || undefined}
                      title={
                        next === null
                          ? "Auto needs at least one"
                          : backdrop === "photos"
                            ? `Only once the album has ${MIN_ALBUM_PHOTOS} photographs`
                            : undefined
                      }
                      onClick={() => next && onChange(next)}
                      className={chipClass(state !== false, next === null)}
                    >
                      <Tick state={state} />
                      {BACKDROP_INFO[backdrop].label}
                      {state === "mixed" && (
                        <span className="figures text-xs text-ink-faint">
                          {on}/{looks}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          );
        })}
      </div>
      <details className="group mt-5 border-t border-hairline pt-1">
        <summary className="flex cursor-pointer items-center gap-2 py-2 text-sm text-ink-soft hover:text-ink pointer-coarse:min-h-11">
          <ChevronRight className="size-4 transition-transform duration-150 group-open:rotate-90" aria-hidden />
          Looks one by one
        </summary>
        <div className="mt-2 flex flex-col gap-4">
          {BACKDROPS.filter((backdrop) => BACKDROP_LOOKS[backdrop].length > 1).map((backdrop) => (
            <fieldset key={backdrop}>
              <legend className="eyebrow mb-2 text-ink-faint">{BACKDROP_INFO[backdrop].label}</legend>
              <div className="flex flex-wrap gap-2">
                {BACKDROP_LOOKS[backdrop].map((look) => {
                  const ref: LookRef = `${backdrop}:${look.id}`;
                  const on = !isLeftOut(ref, excluded);
                  const next = after(ref, on);
                  const note = moodNote(backdrop, look);
                  return (
                    <button
                      key={ref}
                      type="button"
                      role="checkbox"
                      aria-checked={on}
                      aria-disabled={next === null || undefined}
                      title={next === null ? "Auto needs at least one" : undefined}
                      onClick={() => next && onChange(next)}
                      className={chipClass(on, next === null)}
                    >
                      <Tick state={on} />
                      {look.label}
                      {note && <span className="text-xs text-ink-faint">{note}</span>}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          ))}
        </div>
      </details>
      {error && (
        <p role="alert" className="mt-3 text-sm text-madder">
          {error}
        </p>
      )}
    </div>
  );
}

const RUN = {
  skip: (id: number) => skipOrRemove(id),
  onAir: (id: number) => setOnAir(id),
  nothingOn: () => setOnAir(null),
  importReplies: () => importFromReplyCards(),
} satisfies Record<string, (id: number) => Promise<ActionResult>>;

/**
 * A button that runs one of the page's actions on one song. Named by
 * `kind` rather than handed a function, because the page that renders it
 * is a server component and can only pass data across.
 */
export function ActButton({
  kind,
  itemId = 0,
  variant = "subtle",
  confirmText,
  confirmLabel,
  disabled = false,
  children,
}: {
  kind: keyof typeof RUN;
  itemId?: number;
  variant?: "primary" | "subtle" | "ghost" | "danger";
  confirmText?: string;
  /** The confirm button's label when `confirmText` asks first. */
  confirmLabel?: string;
  /** Shut for now; the page says why beside it. */
  disabled?: boolean;
  children: ReactNode;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  function run() {
    setError(null);
    startTransition(async () => {
      const result = await RUN[kind](itemId);
      if (result.status === "error") setError(result.message);
    });
  }

  const button = (onClick: () => void) => (
    <Button size="sm" variant={variant} disabled={pending || disabled} className="pointer-coarse:min-h-11" onClick={onClick}>
      {children}
    </Button>
  );

  return (
    <>
      {confirmText ? (
        <Confirm question={confirmText} confirmLabel={confirmLabel ?? "Go ahead"} cancelLabel="Not now" tone="primary" onConfirm={run}>
          {button}
        </Confirm>
      ) : (
        button(run)
      )}
      {error && (
        <span role="alert" className="self-center text-xs text-madder">
          {error}
        </span>
      )}
    </>
  );
}

function InlineForm({
  action,
  submitLabel,
  children,
}: {
  action: (prev: ActionResult, formData: FormData) => Promise<ActionResult>;
  submitLabel: string;
  children: ReactNode;
}) {
  const [state, formAction, pending] = useActionState(action, idleResult);
  return (
    <form action={formAction} className="space-y-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        {children}
        <Button type="submit" variant="subtle" disabled={pending} className="pointer-coarse:min-h-11">
          {pending ? "Saving…" : submitLabel}
        </Button>
      </div>
      {state.status === "error" && (
        <p role="alert" className="text-sm text-madder">
          {state.message}
        </p>
      )}
    </form>
  );
}

export function AddSongForm() {
  return (
    <InlineForm action={addSong} submitLabel="Add to the list">
      <Field label="Title">
        <input name="title" required maxLength={200} className={inputClass} />
      </Field>
      <Field label="Artist">
        <input name="artist" maxLength={200} className={inputClass} />
      </Field>
    </InlineForm>
  );
}

/** The sound delay moves in steps of this many milliseconds: finer than anyone can see on a projector. */
const DELAY_STEP_MS = 10;
/** How long after the last nudge the delay is saved, so a drag is one save rather than fifty. */
const DELAY_SAVE_MS = 300;

const formatDelay = (ms: number) => (ms > 0 ? `+${ms} ms` : `${ms} ms`);

/**
 * The lyrics screen's timing: how much later the room hears the music than
 * djay plays it, and the beat test to set it by. The screen follows a
 * change within half a second while the test is up, so this is meant to be
 * moved while looking at the projector and listening to the speakers.
 */
export function ScreenTiming({ delayMs, beatTest }: { delayMs: number; beatTest: boolean }) {
  const [value, setValue] = useState(delayMs);
  // A nudge here not yet saved, or being saved.
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [testOn, setTestOn] = useOptimistic(beatTest);
  const [, startTransition] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Taken from the server when it changes there, except while a nudge here
  // is waiting to be saved: the page refreshing itself must not snap the
  // slider back from under a finger.
  const [seen, setSeen] = useState(delayMs);
  if (delayMs !== seen) {
    setSeen(delayMs);
    if (!dirty) setValue(delayMs);
  }

  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);

  function nudge(next: number) {
    const clamped = Math.min(SOUND_DELAY_MAX_MS, Math.max(SOUND_DELAY_MIN_MS, next));
    setValue(clamped);
    setDirty(true);
    setError(null);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      timer.current = null;
      const result = await setSoundDelay(clamped);
      // A nudge made while this one was saving has its own save coming.
      if (timer.current === null) setDirty(false);
      if (result.status === "error") setError(result.message);
    }, DELAY_SAVE_MS);
  }

  function toggleTest() {
    startTransition(async () => {
      setTestOn(!testOn);
      const result = await setBeatTest(!testOn);
      if (result.status === "error") setError(result.message);
    });
  }

  return (
    <div className="rounded-lg border border-hairline bg-card p-5">
      <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
        <div className="min-w-0 max-w-prose">
          <p id="sound-delay-label" className="text-sm font-medium text-ink">
            Sound delay
          </p>
          <p className="mt-1 text-sm text-ink-soft">
            How much later the room hears the music than djay plays it. Turn on the beat test, play a song with a
            steady kick drum, and move this until the flash on the screen lands with the kick. A wired PA is near 0,
            Bluetooth speakers about +200, AirPlay about +2000. A slow projector can need a little below 0.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={testOn}
          onClick={toggleTest}
          className={`inline-flex shrink-0 items-center gap-2 rounded-md border px-3.5 py-2 text-sm font-medium transition-colors duration-150 pointer-coarse:min-h-11 pointer-coarse:text-base ${
            testOn
              ? "border-brass/50 bg-brass-tint/60 text-ink"
              : "border-hairline-strong bg-card text-ink-soft hover:border-ink-faint hover:text-ink"
          }`}
        >
          <span
            aria-hidden
            className={`size-2 rounded-full transition-colors duration-150 ${testOn ? "bg-brass" : "bg-ink-faint/50"}`}
          />
          Beat test on the screen
        </button>
      </div>
      <div className="mt-4 flex items-center gap-3">
        <IconButton
          label={`${DELAY_STEP_MS} ms earlier`}
          onClick={() => nudge(value - DELAY_STEP_MS)}
          disabled={value <= SOUND_DELAY_MIN_MS}
        >
          <Minus className="size-4" aria-hidden />
        </IconButton>
        <div className="min-w-0 flex-1">
          <Slider
            value={value / DELAY_STEP_MS}
            min={SOUND_DELAY_MIN_MS / DELAY_STEP_MS}
            max={SOUND_DELAY_MAX_MS / DELAY_STEP_MS}
            origin={0}
            tone="brass"
            label="Sound delay"
            valueText={formatDelay(value)}
            onChange={(steps) => nudge(steps * DELAY_STEP_MS)}
          />
        </div>
        <IconButton
          label={`${DELAY_STEP_MS} ms later`}
          onClick={() => nudge(value + DELAY_STEP_MS)}
          disabled={value >= SOUND_DELAY_MAX_MS}
        >
          <Plus className="size-4" aria-hidden />
        </IconButton>
        <span className="figures w-20 shrink-0 text-right text-sm text-ink" aria-live="polite">
          {formatDelay(value)}
        </span>
      </div>
      {(value !== 0 || dirty) && (
        <div className="mt-1 flex items-center justify-between gap-3 text-xs text-ink-faint">
          <span>
            {value !== 0 && (
              <button
                type="button"
                onClick={() => nudge(0)}
                className="underline-offset-2 hover:text-ink hover:underline pointer-coarse:min-h-11"
              >
                Back to 0
              </button>
            )}
          </span>
          <span>{dirty ? "Saving…" : null}</span>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-madder">
          {error}
        </p>
      )}
    </div>
  );
}

/** The movement dials move in steps of this many percent. */
const MOVEMENT_STEP_PERCENT = 10;

/**
 * How the lyrics screen's backdrop moves to the music: the push on every
 * beat, and the hold and surge of a drop, each as a percentage of how it
 * was built. Meant to be moved while watching the projector; the screen
 * follows within a couple of seconds.
 */
export function ScreenMovement({ beatPercent, dropPercent }: { beatPercent: number; dropPercent: number }) {
  return (
    <div className="divide-y divide-hairline rounded-lg border border-hairline bg-card">
      <MovementDial
        dial="beat"
        label="Beat"
        hint="How far the backdrop jumps forward on each beat. Hardest in a drop, none in a breakdown. Never brighter, only movement."
        percent={beatPercent}
      />
      <MovementDial
        dial="drop"
        label="Drop"
        hint="How still the backdrop goes in the bar before a drop, and how hard it takes off when the drop lands."
        percent={dropPercent}
      />
    </div>
  );
}

function MovementDial({
  dial,
  label,
  hint,
  percent,
}: {
  dial: "beat" | "drop";
  label: string;
  hint: string;
  percent: number;
}) {
  const [value, setValue] = useState(percent);
  // A move here not yet saved, or being saved.
  const [dirty, setDirty] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Taken from the server when it changes there, except while a move here
  // is waiting to be saved, as with the sound delay.
  const [seen, setSeen] = useState(percent);
  if (percent !== seen) {
    setSeen(percent);
    if (!dirty) setValue(percent);
  }

  useEffect(() => () => {
    if (timer.current !== null) clearTimeout(timer.current);
  }, []);

  function move(next: number) {
    const clamped = Math.min(MOVEMENT_MAX_PERCENT, Math.max(0, next));
    setValue(clamped);
    setDirty(true);
    setError(null);
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      timer.current = null;
      const result = await setScreenMovement(dial, clamped);
      if (timer.current === null) setDirty(false);
      if (result.status === "error") setError(result.message);
    }, DELAY_SAVE_MS);
  }

  const shown = value === 0 ? "Off" : `${value}%`;
  return (
    <div className="p-5">
      <p className="text-sm font-medium text-ink">
        {label}
      </p>
      <p className="mt-1 max-w-prose text-sm text-ink-soft">{hint}</p>
      <div className="mt-4 flex items-center gap-3">
        <IconButton
          label={`${label} ${MOVEMENT_STEP_PERCENT}% less`}
          onClick={() => move(value - MOVEMENT_STEP_PERCENT)}
          disabled={value <= 0}
        >
          <Minus className="size-4" aria-hidden />
        </IconButton>
        <div className="min-w-0 flex-1">
          <Slider
            value={value / MOVEMENT_STEP_PERCENT}
            max={MOVEMENT_MAX_PERCENT / MOVEMENT_STEP_PERCENT}
            origin={MOVEMENT_DEFAULT_PERCENT / MOVEMENT_STEP_PERCENT}
            tone="brass"
            label={label}
            valueText={shown}
            onChange={(steps) => move(steps * MOVEMENT_STEP_PERCENT)}
          />
        </div>
        <IconButton
          label={`${label} ${MOVEMENT_STEP_PERCENT}% more`}
          onClick={() => move(value + MOVEMENT_STEP_PERCENT)}
          disabled={value >= MOVEMENT_MAX_PERCENT}
        >
          <Plus className="size-4" aria-hidden />
        </IconButton>
        <span className="figures w-20 shrink-0 text-right text-sm text-ink" aria-live="polite">
          {shown}
        </span>
      </div>
      {(value !== MOVEMENT_DEFAULT_PERCENT || dirty) && (
        <div className="mt-1 flex items-center justify-between gap-3 text-xs text-ink-faint">
          <span>
            {value !== MOVEMENT_DEFAULT_PERCENT && (
              <button
                type="button"
                onClick={() => move(MOVEMENT_DEFAULT_PERCENT)}
                className="underline-offset-2 hover:text-ink hover:underline pointer-coarse:min-h-11"
              >
                Back to {MOVEMENT_DEFAULT_PERCENT}%
              </button>
            )}
          </span>
          <span>{dirty ? "Saving…" : null}</span>
        </div>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-madder">
          {error}
        </p>
      )}
    </div>
  );
}

export function ThresholdForm({ value }: { value: number }) {
  const [state, formAction, pending] = useActionState(setSkipVotesNeeded, idleResult);
  return (
    <form action={formAction} className="flex flex-wrap items-end gap-3">
      <Field
        label="Votes to skip"
        hint="One per invitation link, and one per phone from the QR code. Skipping is shut while a request waits to go onto djay's deck. As many votes against, and more against than for, take a waiting song off at the next song."
      >
        <input
          name="skipVotesNeeded"
          type="number"
          inputMode="numeric"
          min={1}
          max={500}
          defaultValue={value}
          key={value}
          className={`${inputClass} figures w-28`}
        />
      </Field>
      <Button type="submit" variant="subtle" disabled={pending} className="pointer-coarse:min-h-11">
        {pending ? "Saving…" : "Save"}
      </Button>
      {state.status === "error" && (
        <p role="alert" className="w-full text-sm text-madder">
          {state.message}
        </p>
      )}
    </form>
  );
}

/**
 * The venue's QR code: the dance floor for anyone at the wedding, with no
 * invitation link needed. The image is made on the server and passed in;
 * the SVG is the one to print, since it stays sharp at any size.
 */
export function ShareCodeCard({
  url,
  svg,
}: {
  url: string | null;
  svg: string | null;
}) {
  const [pending, startTransition] = useTransition();
  const [copied, setCopied] = useState(false);

  const [error, setError] = useState<string | null>(null);

  function replace() {
    setError(null);
    startTransition(async () => {
      const result = await newShareCode();
      if (result.status === "error") setError(result.message);
    });
  }

  const errorLine = error && (
    <p role="alert" className="mt-2 text-sm text-madder">
      {error}
    </p>
  );

  async function copy() {
    if (!url) return;
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  if (!url || !svg) {
    return (
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <p className="eyebrow text-ink-faint">The QR code for the venue</p>
          <p className="mt-2 max-w-xl text-sm text-ink-soft">
            One code for the tables, the bar or the wall. Anyone who scans it
            can ask for songs and vote without their invitation link; votes
            from it count once per phone.
          </p>
        </div>
        <Button variant="subtle" disabled={pending} onClick={replace} className="shrink-0 pointer-coarse:min-h-11">
          {pending ? "Making…" : "Make the QR code"}
        </Button>
        {errorLine}
      </div>
    );
  }

  const svgHref = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  return (
    <div className="flex flex-col gap-5 sm:flex-row sm:items-start">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={svgHref}
        alt="QR code for the dance floor"
        width={160}
        height={160}
        className="size-40 shrink-0 rounded-md border border-hairline bg-white p-2"
      />
      <div className="min-w-0 flex-1">
        <p className="eyebrow text-ink-faint">The QR code for the venue</p>
        <p className="mt-2 max-w-xl text-sm text-ink-soft">
          Put it on the tables, the bar or the wall. Anyone who scans it can
          ask for songs and vote without their invitation link; votes from it
          count once per phone. It works while requests are open at the venue
          or to everyone, whether or not the invitation site is published.
        </p>
        <p className="mt-3 truncate font-mono text-xs text-ink-faint">{url}</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="subtle" onClick={copy} className="pointer-coarse:min-h-11">
            {copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
            {copied ? "Copied" : "Copy the link"}
          </Button>
          <a
            href={svgHref}
            download="dance-floor-qr.svg"
            // Dressed as a subtle small Button: a download has to be a link.
            className="inline-flex items-center justify-center gap-2 rounded-md border border-hairline-strong bg-card px-2.5 py-1.5 text-xs font-medium whitespace-nowrap text-ink transition-colors duration-150 hover:border-ink-faint hover:bg-white pointer-coarse:min-h-11"
          >
            <Download size={15} aria-hidden />
            Download to print
          </a>
          <Confirm
            question="Every printed copy of the current code stops working straight away."
            confirmLabel="Replace it"
            pendingLabel="Replacing…"
            pending={pending}
            onConfirm={replace}
          >
            {(ask) => (
              <Button size="sm" variant="ghost" onClick={ask} className="pointer-coarse:min-h-11">
                <RefreshCw size={15} aria-hidden />
                Replace the code
              </Button>
            )}
          </Confirm>
        </div>
        {errorLine}
      </div>
    </div>
  );
}

/**
 * djay's effects, one button each, in the order the laptop's config lists
 * them. A press goes to the bridge on its next poll (every few seconds)
 * and is dropped rather than played late, so the buttons are disabled
 * while the laptop is not checking in: a press then could only be lost.
 * The tick says the app took the press; the line under the panel, from
 * the server, says whether the laptop collected it.
 */
export function EffectsPanel({
  effects,
  live,
}: {
  effects: { name: string; label: string }[];
  live: boolean;
}) {
  const [pending, startTransition] = useTransition();
  const [sent, setSent] = useState<string | null>(null);

  useEffect(() => {
    if (sent === null) return;
    const timer = setTimeout(() => setSent(null), 1500);
    return () => clearTimeout(timer);
  }, [sent]);

  return (
    <div className="flex flex-wrap gap-2">
      {effects.map(({ name, label }) => (
        <Button
          key={name}
          variant="subtle"
          disabled={!live || pending}
          className="min-w-28 pointer-coarse:min-h-11 pointer-coarse:text-base"
          onClick={() =>
            startTransition(async () => {
              const result = await fireEffect(name);
              if (result.status === "error") alert(result.message);
              else setSent(name);
            })
          }
        >
          {sent === name && <Check aria-hidden className="size-4 text-fern" />}
          {label}
          {sent === name && <span className="sr-only">, sent</span>}
        </Button>
      ))}
    </div>
  );
}
