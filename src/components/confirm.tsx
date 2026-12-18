"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * The one way the planner asks "are you sure".
 *
 * The trigger is whatever the caller renders, handed an `ask` to call;
 * asking swaps it in place for the question and two buttons - the action,
 * named for what it does, and Keep. No `window.confirm`: a browser
 * dialog cannot say what will happen in the app's own words, blocks the
 * page and looks like a different program on every platform.
 *
 * Escape and Keep both back out, and focus moves to Keep so a stray
 * Enter never confirms. Used for anything that cannot be taken back or
 * that reaches guests: deleting, issuing a new link, a new QR code,
 * going live.
 */
export function Confirm({
  question,
  confirmLabel,
  pendingLabel,
  cancelLabel = "Keep",
  tone = "danger",
  pending = false,
  onConfirm,
  children,
}: {
  /** What will happen, in a sentence. Shown beside the buttons. */
  question?: ReactNode;
  confirmLabel: string;
  pendingLabel?: string;
  /** The way back out. "Keep" suits a deletion; "Not yet" suits going live. */
  cancelLabel?: string;
  tone?: "danger" | "primary";
  pending?: boolean;
  onConfirm: () => void;
  children: (ask: () => void) => ReactNode;
}) {
  const [asking, setAsking] = useState(false);
  const keepRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!asking) return;
    keepRef.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setAsking(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [asking]);

  if (!asking && !pending) return children(() => setAsking(true));

  return (
    <span role="group" aria-label="Confirm" className="inline-flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
      {question && <span className="max-w-[40ch] text-ink-soft">{question}</span>}
      <span className="inline-flex items-center gap-1.5">
        <button
          type="button"
          disabled={pending}
          onClick={() => {
            onConfirm();
            setAsking(false);
          }}
          className={`rounded-sm font-semibold hover:underline disabled:opacity-50 pointer-coarse:min-h-11 pointer-coarse:px-2 ${
            tone === "danger" ? "text-madder" : "text-ink"
          }`}
        >
          {pending ? (pendingLabel ?? confirmLabel) : confirmLabel}
        </button>
        <span className="text-hairline-strong" aria-hidden>
          /
        </span>
        <button
          ref={keepRef}
          type="button"
          disabled={pending}
          onClick={() => setAsking(false)}
          className="rounded-sm text-ink-soft hover:underline pointer-coarse:min-h-11 pointer-coarse:px-2"
        >
          {cancelLabel}
        </button>
      </span>
    </span>
  );
}
