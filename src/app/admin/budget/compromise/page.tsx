import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { PriorityBars } from "@/components/priority-bars";
import { EmptyState, PageHeader } from "@/components/ui";
import {
  compromiseOrder,
  computeBudget,
  cumulativeSavings,
  isContested,
  type BudgetLine,
  type GuestCounts,
  type ItemChoice,
} from "@/lib/budget";
import { formatCentsWhole } from "@/lib/money";
import { getSettings } from "@/lib/queries";
import { BudgetTabs } from "../budget-tabs";
import {
  loadBudgetItems,
  loadScenarios,
  scenarioChoiceMap,
  scenarioCounts,
  countsFromGuestList,
} from "../queries";
import { CompromiseScenarioPicker } from "./scenario-select";

export const dynamic = "force-dynamic";

export default async function CompromisePage({
  searchParams,
}: PageProps<"/admin/budget/compromise">) {
  const params = await searchParams;
  const [settings, items, scenarios, guestListCounts] = await Promise.all([
    getSettings(),
    loadBudgetItems(),
    loadScenarios(),
    countsFromGuestList(),
  ]);

  const requestedId = typeof params.s === "string" ? Number(params.s) : NaN;
  const scenario = scenarios.find((s) => s.id === requestedId) ?? null;

  const counts: GuestCounts = scenario
    ? scenarioCounts(scenario)
    : guestListCounts;
  const choices: Map<number, ItemChoice> = scenario
    ? scenarioChoiceMap(scenario)
    : new Map();

  const budget = computeBudget(items, choices, counts);
  const ordered = compromiseOrder(budget.lines);
  const contested = ordered.filter(isContested);

  // The order is already "least wanted first", so the running column
  // answers "how far down this list do we have to go?".
  const running = cumulativeSavings(ordered);
  const withRunning = ordered.map((line, i) => ({
    line,
    cumulativeCents: running[i],
    tryHref: tryCutHref(ordered.slice(0, i + 1), scenario?.id ?? null, counts),
  }));

  const alreadyCut = budget.lines.filter((l) => l.excluded);

  return (
    <>
      <PageHeader eyebrow="What it costs" title="Budget">
        <BudgetTabs />
        <p className="mt-4 max-w-[70ch] text-sm text-ink-soft">
          Every item ranked by how much the two of you want it, least wanted
          first, and by cost within each rank. The last column is what you
          would save by cutting everything down to that row; pick a figure to
          try that cut in the modeller.
        </p>
        {scenarios.length > 0 && (
          <div className="mt-4">
            <CompromiseScenarioPicker
              scenarios={scenarios.map((s) => ({ id: s.id, name: s.name }))}
              selected={scenario?.id ?? null}
              guestListLabel={`Everyone attending (${guestListCounts.adults} + ${guestListCounts.children})`}
            />
          </div>
        )}
      </PageHeader>

      {items.length === 0 ? (
        <EmptyState
          title="Nothing to weigh up yet"
          hint="Add budget items with priorities and this view will rank them."
        />
      ) : (
        <>
          {contested.length > 0 && (
            <section className="mb-8 rounded-lg border border-brass/30 bg-brass-tint/40 p-5">
              <h2 className="eyebrow text-brass">
                Worth talking about ({contested.length})
              </h2>
              <p className="mt-1.5 text-sm text-ink-soft">
                You two are two or more points apart on these. Together they
                come to{" "}
                <span className="figures font-medium text-ink">
                  {formatCentsWhole(
                    contested.reduce((sum, l) => sum + l.totalCents, 0),
                  )}
                </span>
                .
              </p>
              <ul className="mt-3 flex flex-wrap gap-2">
                {contested.map((line) => (
                  <li
                    key={line.item.id}
                    className="inline-flex items-center gap-2 rounded-full border border-brass/30 bg-card px-3 py-1.5 text-xs"
                  >
                    <span className="font-medium">{line.item.name}</span>
                    <PriorityBars
                      priorityA={line.item.priorityA}
                      priorityB={line.item.priorityB}
                      nameA={settings.partnerAName}
                      nameB={settings.partnerBName}
                    />
                    <span className="figures text-ink-soft">
                      {formatCentsWhole(line.totalCents)}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div className="overflow-x-auto rounded-lg border border-hairline bg-card shadow-card">
            <table className="w-full min-w-3xl text-sm">
              <thead>
                <tr className="border-b border-hairline text-left">
                  <th className="eyebrow px-4 py-3 font-semibold text-ink-faint">
                    Item
                  </th>
                  <th className="eyebrow px-3 py-3 font-semibold text-ink-faint">
                    {settings.partnerAName} / {settings.partnerBName}
                  </th>
                  <th className="eyebrow px-3 py-3 text-right font-semibold text-ink-faint">
                    Combined
                  </th>
                  <th className="eyebrow px-4 py-3 text-right font-semibold text-ink-faint">
                    Cost
                  </th>
                  <th className="eyebrow px-4 py-3 text-right font-semibold text-ink-faint">
                    Cut to here
                  </th>
                </tr>
              </thead>
              <tbody>
                {withRunning.map(({ line, cumulativeCents, tryHref }) => {
                  const flagged = isContested(line);
                  return (
                    <tr
                      key={line.item.id}
                      className={`border-b border-hairline/60 last:border-0 transition-colors duration-150 hover:bg-brass-tint/25 ${
                        flagged ? "bg-brass-tint/30" : ""
                      } ${line.excluded ? "sunk" : ""}`}
                    >
                      <td className="px-4 py-2.5">
                        <span
                          className={`font-medium ${line.excluded ? "line-through" : ""}`}
                        >
                          {line.item.name}
                        </span>
                        {flagged && (
                          <span className="ml-2 text-xs font-medium text-brass">
                            {line.priorityGap} apart
                          </span>
                        )}
                        <span className="block text-xs text-ink-faint">
                          {line.item.category}
                          {line.option && ` · ${line.option.label}`}
                        </span>
                      </td>
                      <td className="px-3 py-2.5">
                        <PriorityBars
                          priorityA={line.item.priorityA}
                          priorityB={line.item.priorityB}
                          nameA={settings.partnerAName}
                          nameB={settings.partnerBName}
                        />
                      </td>
                      <td className="figures px-3 py-2.5 text-right text-xs text-ink-soft">
                        {line.combinedPriority}/10
                      </td>
                      <td className="figures px-4 py-2.5 text-right font-medium">
                        {line.excluded ? (
                          <span className="text-xs font-normal text-madder">
                            Already cut
                          </span>
                        ) : (
                          formatCentsWhole(line.totalCents)
                        )}
                      </td>
                      <td className="px-4 py-1.5 text-right text-xs">
                        {line.excluded ? (
                          <span className="text-ink-faint">-</span>
                        ) : (
                          <Link
                            href={tryHref}
                            aria-label={`Try cutting everything down to ${line.item.name}, saving ${formatCentsWhole(cumulativeCents)}`}
                            className="figures inline-flex items-center gap-1 rounded-md px-2 py-1 text-ink-soft underline decoration-hairline-strong underline-offset-4 transition-colors hover:bg-brass-tint/60 hover:text-ink hover:decoration-ink pointer-coarse:min-h-11"
                          >
                            {formatCentsWhole(cumulativeCents)}
                            <ArrowUpRight size={12} aria-hidden />
                          </Link>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <p className="mt-3 text-xs text-ink-soft">
            Total as modelled:{" "}
            <span className="figures">{formatCentsWhole(budget.totalCents)}</span>{" "}
            at <span className="figures">{counts.adults}</span> adults and{" "}
            <span className="figures">{counts.children}</span> children
            {alreadyCut.length > 0 && (
              <>
                {" "}
                · <span className="figures">{alreadyCut.length}</span> item
                {alreadyCut.length === 1 ? "" : "s"} already cut in this scenario
              </>
            )}
            .
          </p>
        </>
      )}
    </>
  );
}

/** The modeller, opened on this view's scenario with these lines cut. */
function tryCutHref(lines: BudgetLine[], scenarioId: number | null, counts: GuestCounts): string {
  const params = new URLSearchParams();
  if (scenarioId !== null) params.set("from", String(scenarioId));
  params.set("adults", String(counts.adults));
  params.set("children", String(counts.children));
  params.set("cut", lines.filter((l) => !l.excluded).map((l) => l.item.id).join(","));
  return `/admin/budget?${params}`;
}
