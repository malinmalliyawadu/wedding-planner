/**
 * Two stacked five-step bars: side A in sage, side B in rose. Reading
 * them together shows at a glance where the two of you disagree.
 */
export function PriorityBars({
  priorityA,
  priorityB,
  nameA,
  nameB,
}: {
  priorityA: number;
  priorityB: number;
  nameA: string;
  nameB: string;
}) {
  return (
    <span
      className="inline-flex flex-col gap-1"
      title={`${nameA} ${priorityA}/5 · ${nameB} ${priorityB}/5`}
    >
      <span className="sr-only">
        {nameA} rates this {priorityA} of 5, {nameB} rates it {priorityB} of 5
      </span>
      <Bar value={priorityA} filled="bg-sage-mid" />
      <Bar value={priorityB} filled="bg-rose-mid" />
    </span>
  );
}

function Bar({ value, filled }: { value: number; filled: string }) {
  return (
    // Big enough to read across a table: this is the disagreement signal,
    // and at 5x3px it was the smallest mark on the page. Empty steps sit
    // in the strong hairline so the scale itself is visible.
    <span aria-hidden className="flex gap-[2px]">
      {[1, 2, 3, 4, 5].map((step) => (
        <span
          key={step}
          className={`h-1 w-2 rounded-[1px] ${step <= value ? filled : "bg-hairline-strong"}`}
        />
      ))}
    </span>
  );
}
