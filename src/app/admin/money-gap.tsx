import Link from "next/link";
import { ArrowRight, CircleAlert } from "lucide-react";
import { formatCentsWhole } from "@/lib/money";
import type { MoneyPicture } from "./money-picture";

/**
 * The line that joins the budget to the savings plan. Each page models
 * one half - what the choices cost, and what is scheduled to be paid -
 * and this says, on both, how far apart the halves are and links to the
 * other. Worded from the page it sits on, so it always reads as "the
 * other half says".
 */
export function MoneyGap({
  money,
  on,
}: {
  money: MoneyPicture;
  on: "budget" | "savings";
}) {
  const gap = money.unscheduledCents;
  const figure = (cents: number) => (
    <span className="figures font-medium text-ink">
      {formatCentsWhole(cents)}
    </span>
  );

  const sentence =
    on === "budget" ? (
      <>
        The savings plan has {figure(money.scheduledCents)} of payments
        scheduled
        {gap > 0 ? (
          <>
            ; {figure(gap)} of what the budget costs at base is not on it yet.
          </>
        ) : gap < 0 ? (
          <>, {figure(-gap)} more than the budget costs at base.</>
        ) : (
          <>, which is everything the budget costs at base.</>
        )}
      </>
    ) : (
      <>
        The budget costs {figure(money.modelledCents)} at base for{" "}
        {money.counts.adults} adults and {money.counts.children} children
        {gap > 0 ? (
          <>
            ; {figure(gap)} of it has no payment scheduled yet, so this
            projection does not see it.
          </>
        ) : gap < 0 ? (
          <>, {figure(-gap)} less than is scheduled here.</>
        ) : (
          <>, and every dollar of it is scheduled here.</>
        )}
      </>
    );

  return (
    <p className="mb-6 flex flex-col gap-2 rounded-md border border-hairline bg-card px-4 py-3 text-sm text-ink-soft sm:flex-row sm:items-center sm:justify-between sm:gap-6">
      <span className="text-pretty">{sentence}</span>
      <Link
        href={on === "budget" ? "/admin/savings" : "/admin/budget"}
        className="inline-flex shrink-0 items-center gap-1.5 font-medium text-ink underline-offset-4 hover:underline pointer-coarse:min-h-11"
      >
        {on === "budget" ? "Savings" : "Budget"}
        <ArrowRight size={14} aria-hidden />
      </Link>
    </p>
  );
}

/** Payments past their due date and still unpaid, said once, at the top. */
export function OverdueAlert({
  money,
  href,
}: {
  money: MoneyPicture;
  href?: string;
}) {
  const { count, cents } = money.overdue;
  if (count === 0) return null;
  const body = (
    <>
      <CircleAlert size={16} className="mt-0.5 shrink-0" aria-hidden />
      <span>
        <span className="font-semibold">
          {count === 1 ? "A payment is" : `${count} payments are`} overdue
        </span>
        {" - "}
        <span className="figures">{formatCentsWhole(cents)}</span>. Mark{" "}
        {count === 1 ? "it" : "them"} paid, or move the due date
        {href ? ", in Savings" : " below"}.
      </span>
    </>
  );
  const className =
    "mb-6 flex items-start gap-3 rounded-md border border-madder/25 bg-madder-tint px-4 py-3 text-sm text-madder";
  return href ? (
    <Link
      href={href}
      className={`${className} transition-colors hover:border-madder/50`}
    >
      {body}
    </Link>
  ) : (
    <p role="status" className={className}>
      {body}
    </p>
  );
}
