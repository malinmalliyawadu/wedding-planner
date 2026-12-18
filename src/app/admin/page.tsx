import Link from "next/link";
import type { ReactNode } from "react";
import { db } from "@/db";
import { PageHeader } from "@/components/ui";
import { getSettings } from "@/lib/queries";
import { daysUntilNZ, formatDateFull, formatDateShort } from "@/lib/dates";
import { formatCentsWhole } from "@/lib/money";
import {
  buildChaseList,
  countAttending,
  repliedHouseholds,
} from "@/lib/rsvp-summary";
import { OverdueAlert } from "./money-gap";
import { loadMoneyPicture } from "./money-picture";

export const dynamic = "force-dynamic";

/**
 * The planner's front page, and it leads with the money, because the
 * money is why the planner exists: what the wedding costs as things
 * stand, and whether the plan pays for it on the day each bill falls due.
 * People come second, the countdown is the header's eyebrow.
 *
 * It used to open on a decorative card repeating the two names the
 * sidebar already carries, with nothing about money anywhere on it; on a
 * phone that card was the whole first screen.
 */
export default async function OverviewPage() {
  const [settings, money, households, guestRows, tables] = await Promise.all([
    getSettings(),
    loadMoneyPicture(),
    db.query.households.findMany({ with: { guests: true } }),
    db.query.guests.findMany(),
    db.query.tables.findMany({ with: { guests: true } }),
  ]);

  const days =
    settings.weddingDate !== null ? daysUntilNZ(settings.weddingDate) : null;
  const when =
    settings.weddingDate !== null ? formatDateFull(settings.weddingDate) : null;
  const eyebrow = [
    when,
    days !== null && days > 0
      ? `${days} days to go`
      : days === 0
        ? "Today"
        : null,
  ]
    .filter(Boolean)
    .join(" · ");

  // Replies, read the same way the invitations page reads them, so the
  // two pages give one answer to "who has replied".
  const rsvp = households.map((h) => ({
    id: h.id,
    name: h.name,
    inviteToken: h.inviteToken,
    respondedAt: h.rsvpRespondedAt,
    guests: h.guests,
  }));
  const coming = countAttending(guestRows);
  const replied = repliedHouseholds(rsvp).length;
  const toChase = buildChaseList(rsvp).length;
  const dietary = guestRows.filter(
    (g) => g.rsvpStatus === "attending" && g.dietaryNotes !== null,
  ).length;

  const seats = tables.reduce((n, t) => n + t.capacity, 0);
  const seated = tables.reduce((n, t) => n + t.guests.length, 0);
  const toSeat = guestRows.filter(
    (g) => g.rsvpStatus === "attending" && g.ageBracket !== "infant",
  ).length;

  const { savings } = money;
  const unscheduled = money.unscheduledCents;

  return (
    <>
      {/* The names are on the spine already; the page says what it is for. */}
      <PageHeader eyebrow={eyebrow || "Overview"} title="Where things stand" />

      <OverdueAlert money={money} href="/admin/savings" />

      <section aria-labelledby="money-heading">
        <h2 id="money-heading" className="font-display text-xl">
          The money
        </h2>
        <dl className="mt-3 grid grid-cols-1 gap-px overflow-hidden rounded-lg border border-hairline bg-hairline sm:grid-cols-2 lg:grid-cols-4">
          <Stat
            label="Costs as things stand"
            value={formatCentsWhole(money.modelledCents)}
            note={`At base costs, for ${money.counts.adults} adults and ${money.counts.children} children`}
            href="/admin/budget"
          />
          <Stat
            label="Arranged to pay"
            value={formatCentsWhole(money.scheduledCents)}
            note={
              unscheduled > 0
                ? `${formatCentsWhole(unscheduled)} not on the schedule yet`
                : unscheduled < 0
                  ? `${formatCentsWhole(-unscheduled)} more than the budget says`
                  : "Every dollar is on the schedule"
            }
            tone={unscheduled > 0 ? "brass" : undefined}
            href="/admin/savings"
          />
          {savings ? (
            <>
              <Stat
                label="Needed each month"
                value={formatCentsWhole(savings.requiredMonthlyCents)}
                note={`You plan to put in ${formatCentsWhole(savings.plannedMonthlyCents)}`}
                tone={
                  savings.plannedMonthlyCents < savings.requiredMonthlyCents
                    ? "madder"
                    : "fern"
                }
                href="/admin/savings"
              />
              <Stat
                label="First day you would be short"
                value={
                  savings.firstShortDate
                    ? formatDateShort(savings.firstShortDate)
                    : "Never"
                }
                note={
                  savings.firstShortDate
                    ? "On the current monthly plan"
                    : "Every payment is covered on the day it falls due"
                }
                tone={savings.firstShortDate ? "madder" : "fern"}
                href="/admin/savings"
              />
            </>
          ) : (
            <Stat
              label="Savings plan"
              value="No date"
              note="Set the wedding date to project the savings"
              href="/admin/settings"
            />
          )}
        </dl>
      </section>

      <section aria-labelledby="people-heading" className="mt-10">
        <h2 id="people-heading" className="font-display text-xl">
          The people
        </h2>
        <dl className="mt-3 grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-hairline bg-hairline lg:grid-cols-4">
          <Stat
            label="Coming"
            value={String(coming.bodies)}
            note={`${coming.catered} to cater for`}
            href="/admin/guests?rsvp=attending"
          />
          <Stat
            label="Replied"
            value={String(replied)}
            note={`of ${households.length} households`}
            href="/admin/invitations?show=replied"
          />
          <Stat
            label="To chase"
            value={String(toChase)}
            note={
              toChase === 0
                ? "Everyone has answered"
                : "Households still to answer"
            }
            href="/admin/invitations?show=chase"
          />
          <Stat
            label="Dietary notes"
            value={String(dietary)}
            note="Among those coming"
            href="/admin/guests?rsvp=attending"
          />
        </dl>

        <div className="mt-6 flex flex-col gap-1 rounded-lg border border-hairline bg-card px-5 py-4 shadow-card sm:flex-row sm:items-baseline sm:justify-between">
          <p className="text-sm text-ink-soft">
            <span className="figures text-lg text-ink">{seated}</span> of{" "}
            <span className="figures">{seats}</span> seats filled, for{" "}
            <span className="figures">{toSeat}</span>{" "}
            {toSeat === 1 ? "guest" : "guests"} coming who need a chair.
          </p>
          <Link
            href="/admin/seating"
            className="inline-flex min-h-11 items-center text-sm font-medium text-ink-soft underline-offset-4 hover:text-ink hover:underline sm:min-h-0"
          >
            The seating plan
          </Link>
        </div>
      </section>
    </>
  );
}

/**
 * One figure in a ledger strip: the term, the number, a line on what it
 * means, the whole cell a link to where it is worked out. The link sits
 * inside the definition and is stretched over the cell, so the term and
 * its definition stay the dl's own children.
 */
function Stat({
  label,
  value,
  note,
  href,
  tone,
}: {
  label: string;
  value: string;
  note: ReactNode;
  href: string;
  tone?: "brass" | "madder" | "fern";
}) {
  const noteTone =
    tone === "madder"
      ? "text-madder"
      : tone === "fern"
        ? "text-fern"
        : tone === "brass"
          ? "text-brass"
          : "text-ink-faint";
  return (
    <div className="group relative bg-card px-5 py-4 transition-colors duration-150 hover:bg-brass-tint/30">
      <dt className="text-xs font-medium text-ink-soft group-hover:text-ink">
        {label}
      </dt>
      <dd className="mt-1">
        <Link
          href={href}
          className="figures block text-2xl text-ink after:absolute after:inset-0 after:content-['']"
        >
          {value}
        </Link>
        <span className={`mt-1 block text-xs leading-snug ${noteTone}`}>
          {note}
        </span>
      </dd>
    </div>
  );
}
