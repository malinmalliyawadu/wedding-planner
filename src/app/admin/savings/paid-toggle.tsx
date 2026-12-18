"use client";

import { useTransition } from "react";
import { Check } from "lucide-react";
import { setPaymentPaid } from "./actions";

/** Tick a payment off the schedule, or put it back. */
export function PaidToggle({
  id,
  paid,
  label,
}: {
  id: number;
  paid: boolean;
  label: string;
}) {
  const [pending, startTransition] = useTransition();

  return (
    <button
      role="switch"
      aria-checked={paid}
      // The state is aria-checked's to announce; a label that flipped with
      // it read "Mark … unpaid, on", which says the opposite of itself.
      aria-label={`${label} paid`}
      title={paid ? "Mark unpaid" : "Mark paid"}
      disabled={pending}
      onClick={() => startTransition(async () => setPaymentPaid(id, !paid))}
      // A 20px circle to look at and a 44px one to hit on a phone: the
      // pseudo-element widens the target without moving the layout.
      className={`relative inline-flex h-5 w-5 items-center justify-center rounded-full border transition-colors duration-150 after:absolute after:-inset-1 after:content-[''] disabled:opacity-50 pointer-coarse:after:-inset-3 ${
        paid
          ? "border-fern bg-fern text-white"
          : "border-ink-faint text-transparent hover:border-fern hover:text-fern/40"
      }`}
    >
      <Check size={12} strokeWidth={3} aria-hidden />
    </button>
  );
}
