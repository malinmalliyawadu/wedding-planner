"use client";

import { SectionTabs } from "@/components/section-tabs";

/**
 * The two halves of choosing a venue, and they are deliberately separate
 * pages: what each place costs and whether everyone fits is arithmetic,
 * and which one you would rather get married at is not. Putting them in
 * one table would let the second quietly read as a column of the first.
 */
const TABS = [
  { href: "/admin/venues", label: "Compare" },
  { href: "/admin/venues/rank", label: "Rank" },
] as const;

/** The guest counts travel between the two views; see `SectionTabs`. */
export function VenueTabs() {
  return <SectionTabs label="Venue views" tabs={TABS} keep={["adults", "children"]} />;
}
