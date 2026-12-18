"use client";

import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
import type { GuestCounts } from "@/lib/budget";

/**
 * Guest counts held in client state and mirrored into the address bar as
 * `?adults=&children=`, so a figure you are modelling survives moving
 * between the budget's views and can be sent to the other one of you -
 * the same reason scenario selection lives in `?s=`.
 *
 * The URL is written with `history.replaceState`, which the App Router
 * observes without a navigation: a slider drag must not refetch the page
 * or fill the back button with every notch it passed. Counts equal to the
 * fallback are left out of the URL, so an untouched page keeps a clean
 * address and follows the guest list as it changes.
 */
export function useUrlCounts(fallback: GuestCounts) {
  const params = useSearchParams();
  const [counts, setCounts] = useState<GuestCounts>(() => ({
    adults: readCount(params.get("adults")) ?? fallback.adults,
    children: readCount(params.get("children")) ?? fallback.children,
  }));

  useEffect(() => {
    const url = new URL(window.location.href);
    const atFallback = counts.adults === fallback.adults && counts.children === fallback.children;
    if (atFallback) {
      url.searchParams.delete("adults");
      url.searchParams.delete("children");
    } else {
      url.searchParams.set("adults", String(counts.adults));
      url.searchParams.set("children", String(counts.children));
    }
    if (url.href !== window.location.href) {
      // null, not history.state: Next ignores a call carrying its own
      // internal state and would then never tell useSearchParams.
      window.history.replaceState(null, "", url);
    }
  }, [counts, fallback.adults, fallback.children]);

  return [counts, setCounts] as const;
}

function readCount(raw: string | null): number | null {
  if (raw === null || !/^\d{1,4}$/.test(raw)) return null;
  return Number(raw);
}
