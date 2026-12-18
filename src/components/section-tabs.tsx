"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";

/**
 * The views of one planner section - Budget's modeller, comparison and
 * compromise; the venue table and the ranking; the seating plan and the
 * tables it fills; the invitations and what they say. One component so
 * every section offers its views the same way: these used to be pills in
 * two places and header buttons and back links in the others.
 *
 * `keep` names the query parameters that mean the same thing on every
 * tab - the guest counts you were modelling at, say - so moving between
 * views does not quietly reset what you were looking at.
 */
export function SectionTabs({
  label,
  tabs,
  keep = [],
}: {
  label: string;
  tabs: readonly { href: string; label: string }[];
  keep?: readonly string[];
}) {
  const pathname = usePathname();
  const params = useSearchParams();
  const carried = new URLSearchParams();
  for (const key of keep) {
    const value = params.get(key);
    if (value !== null) carried.set(key, value);
  }
  const query = carried.toString();

  return (
    <nav aria-label={label} className="mt-4 flex flex-wrap gap-1">
      {tabs.map((tab) => {
        const active = pathname === tab.href;
        return (
          <Link
            key={tab.href}
            href={query ? `${tab.href}?${query}` : tab.href}
            aria-current={active ? "page" : undefined}
            className={`inline-flex items-center rounded-md px-3 py-1.5 text-xs font-medium transition-colors duration-150 pointer-coarse:min-h-11 pointer-coarse:text-sm ${
              active ? "bg-ink text-paper" : "text-ink-soft hover:bg-brass-tint/60 hover:text-ink"
            }`}
          >
            {tab.label}
          </Link>
        );
      })}
    </nav>
  );
}
