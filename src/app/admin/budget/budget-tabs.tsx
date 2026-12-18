"use client";

import { SectionTabs } from "@/components/section-tabs";

const TABS = [
  { href: "/admin/budget", label: "Modeller" },
  { href: "/admin/budget/scenarios", label: "Compare" },
  { href: "/admin/budget/compromise", label: "Compromise" },
] as const;

/** The guest counts travel between the three views; see `SectionTabs`. */
export function BudgetTabs() {
  return <SectionTabs label="Budget views" tabs={TABS} keep={["adults", "children"]} />;
}
