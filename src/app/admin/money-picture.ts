import { asc } from "drizzle-orm";
import { db } from "@/db";
import { contributions, payments } from "@/db/schema";
import { computeBudget, type GuestCounts } from "@/lib/budget";
import { todayNZ } from "@/lib/dates";
import {
  compareISO,
  projectCashflow,
  requiredMonthlyContribution,
} from "@/lib/projection";
import { getSettings } from "@/lib/queries";
import { countsFromGuestList, loadBudgetItems } from "./budget/queries";

/**
 * The two questions the planner exists for, answered once, for every page
 * that needs to say them: what the wedding costs as things stand, and
 * whether the savings plan pays for it on time.
 *
 * The budget and the savings projection are deliberately separate models -
 * one prices choices, the other walks the payments you have actually
 * scheduled - and for a long time nothing put them side by side, so the
 * gap between "what it costs" and "what we have arranged to pay" was
 * there to be found only by adding up two pages in your head. This is
 * where that gap is computed, and the Overview, the modeller and the
 * savings page all say the same figure because they all read it here.
 *
 * No new arithmetic: `budget.ts` and `projection.ts` do the sums.
 */
export type MoneyPicture = {
  /** Every item at base cost, for everyone attending or yet to reply. */
  modelledCents: number;
  counts: GuestCounts;
  /** Every payment on the schedule, settled or not. */
  scheduledCents: number;
  /** What the schedule has not yet accounted for. Negative means more is scheduled than modelled. */
  unscheduledCents: number;
  /** Null when there is no wedding date to project to. */
  savings: {
    requiredMonthlyCents: number;
    plannedMonthlyCents: number;
    /** The first day the balance would go below zero on the current plan. */
    firstShortDate: string | null;
    /** Payments no monthly plan can reach in time. */
    unreachableCount: number;
  } | null;
  overdue: { count: number; cents: number };
};

export async function loadMoneyPicture(): Promise<MoneyPicture> {
  const today = todayNZ();
  const [settings, items, counts, contributionRows, paymentRows] = await Promise.all([
    getSettings(),
    loadBudgetItems(),
    countsFromGuestList(),
    db.select().from(contributions).orderBy(asc(contributions.date)),
    db.select().from(payments).orderBy(asc(payments.dueDate)),
  ]);

  const modelledCents = computeBudget(items, new Map(), counts).totalCents;
  const scheduledCents = paymentRows.reduce((sum, p) => sum + p.amountCents, 0);

  const overdueRows = paymentRows.filter(
    (p) => p.paidDate === null && compareISO(p.dueDate, today) < 0,
  );

  let savings: MoneyPicture["savings"] = null;
  if (settings.weddingDate !== null) {
    const base = {
      today,
      weddingDate: settings.weddingDate,
      contributions: contributionRows.map((c) => ({
        date: c.date,
        amountCents: c.amountCents,
        source: c.source,
      })),
      payments: paymentRows.map((p) => ({
        id: p.id,
        label: "",
        dueDate: p.dueDate,
        amountCents: p.amountCents,
        paidDate: p.paidDate,
      })),
      contributionDayOfMonth: settings.contributionDayOfMonth,
    };
    const required = requiredMonthlyContribution({ ...base, monthlyContributionCents: 0 });
    const projection = projectCashflow({
      ...base,
      monthlyContributionCents: settings.monthlyContributionCents,
    });
    savings = {
      requiredMonthlyCents: required.monthlyCents,
      plannedMonthlyCents: settings.monthlyContributionCents,
      firstShortDate: projection.firstNegativeDate,
      unreachableCount: required.unreachable.length,
    };
  }

  return {
    modelledCents,
    counts,
    scheduledCents,
    unscheduledCents: modelledCents - scheduledCents,
    savings,
    overdue: {
      count: overdueRows.length,
      cents: overdueRows.reduce((sum, p) => sum + p.amountCents, 0),
    },
  };
}
