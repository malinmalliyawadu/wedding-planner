"use client";

import { useEffect } from "react";
import { Notice } from "./notice";

/**
 * A public page that fails to load - the database unreachable, say. Next's
 * default is a white sheet with a developer's sentence on it; a guest
 * gets the stationery and a way to try again instead. The dance floor
 * has its own, in the room's colours (`_dance-floor/error-screen.tsx`).
 */
export default function PublicError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <Notice
      title="A moment, please"
      action={
        <button
          type="button"
          onClick={() => retry()}
          className="inline-flex min-h-12 cursor-pointer items-center justify-center rounded-full bg-ink px-8 text-[0.8125rem] font-semibold tracking-caps text-paper uppercase transition-colors hover:bg-spine-raised"
        >
          Try again
        </button>
      }
    >
      <p>This page did not load properly. It is usually the connection - please try again.</p>
    </Notice>
  );
}
