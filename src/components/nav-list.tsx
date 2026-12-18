"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Armchair,
  CalendarDays,
  ClipboardList,
  Disc3,
  Gauge,
  House,
  Images,
  Landmark,
  MailOpen,
  PiggyBank,
  Scale,
  Users,
  type LucideIcon,
} from "lucide-react";

/**
 * The planner lives under /admin so that `/` can be the guests' landing
 * page. Nothing here is reachable without the password.
 */
type Item = {
  href: string;
  label: string;
  icon: LucideIcon;
  countKey?: "guests" | "households";
  /** Other paths that belong to this item, for the current-page mark. */
  also?: string[];
};

/*
 * Grouped, and money first: the budget and the savings projection are
 * why the planner exists, and they used to be tenth and eleventh in a
 * flat list of thirteen, after the photographs and the dance floor.
 * Tables is not an item of its own any more - it is the same chairs the
 * seating plan arranges, and the plan links to it.
 */
const GROUPS: { label: string | null; items: Item[] }[] = [
  { label: null, items: [{ href: "/admin", label: "Overview", icon: Gauge }] },
  {
    label: "Money",
    items: [
      { href: "/admin/budget", label: "Budget", icon: Scale },
      { href: "/admin/savings", label: "Savings", icon: PiggyBank },
      { href: "/admin/venues", label: "Venues", icon: Landmark },
    ],
  },
  {
    label: "People",
    items: [
      { href: "/admin/guests", label: "Guests", icon: Users, countKey: "guests" },
      { href: "/admin/households", label: "Households", icon: House, countKey: "households" },
      { href: "/admin/invitations", label: "Invitations", icon: MailOpen },
      { href: "/admin/seating", label: "Seating", icon: Armchair, also: ["/admin/tables"] },
    ],
  },
  {
    label: "The day",
    items: [
      { href: "/admin/timeline", label: "Timeline", icon: CalendarDays },
      { href: "/admin/run-sheet", label: "Run sheet", icon: ClipboardList },
    ],
  },
  {
    label: "On the night",
    items: [
      { href: "/admin/dance-floor", label: "Dance floor", icon: Disc3 },
      { href: "/admin/photos", label: "Photographs", icon: Images },
    ],
  },
];

export function NavList({
  counts,
}: {
  counts: { guests: number; households: number };
}) {
  const pathname = usePathname();

  return (
    <nav className="flex-1 px-3 py-5" aria-label="Main">
      <div className="space-y-5">
        {GROUPS.map((group) => (
          <div key={group.label ?? "top"}>
            {group.label && (
              <p className="mb-1.5 px-3 text-[0.6875rem] font-semibold tracking-caps text-spine-ink-soft uppercase" aria-hidden>
                {group.label}
              </p>
            )}
            <ul className="space-y-0.5" aria-label={group.label ?? undefined}>
              {group.items.map((item) => {
                // The overview is only current on its own path; every
                // other item also lights up for its children, so
                // /admin/guests/import still shows Guests as the section
                // you are in.
                const active =
                  item.href === "/admin"
                    ? pathname === "/admin"
                    : [item.href, ...(item.also ?? [])].some((href) => pathname.startsWith(href));
                const Icon = item.icon;
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-current={active ? "page" : undefined}
                      className={`group flex items-center gap-3 rounded-md px-3 py-2 text-sm transition-colors duration-150 pointer-coarse:min-h-11 ${
                        active
                          ? "bg-spine-raised text-spine-ink"
                          : "text-spine-ink-soft hover:bg-spine-raised/60 hover:text-spine-ink"
                      }`}
                    >
                      <Icon
                        size={15}
                        strokeWidth={1.75}
                        className={active ? "text-brass-bright" : undefined}
                        aria-hidden
                      />
                      <span className="tracking-wide">{item.label}</span>
                      {item.countKey && (
                        <span className="figures ml-auto text-xs text-spine-ink-soft">
                          {counts[item.countKey]}
                        </span>
                      )}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
    </nav>
  );
}
