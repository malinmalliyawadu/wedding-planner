"use client";

import { SectionTabs } from "@/components/section-tabs";

/**
 * The plan and the tables it fills are one subject - the same chairs -
 * so they are one item in the sidebar with two views, rather than two
 * items that each looked like the place to go.
 */
const TABS = [
  { href: "/admin/seating", label: "Plan" },
  { href: "/admin/tables", label: "Tables" },
] as const;

export function SeatingTabs() {
  return <SectionTabs label="Seating views" tabs={TABS} />;
}
