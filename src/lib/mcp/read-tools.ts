import type { McpServer } from "@modelcontextprotocol/server";
import { and, asc, eq, ilike, isNotNull, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { z } from "zod";
import { loadMoneyPicture } from "@/app/admin/money-picture";
import {
  countsFromGuestList,
  loadBudgetItems,
  loadScenarios,
  scenarioChoiceMap,
  scenarioCounts,
} from "@/app/admin/budget/queries";
import { loadRunSheet } from "@/app/admin/run-sheet/queries";
import { db } from "@/db";
import {
  budgetItems,
  contributions,
  faqItems,
  guests,
  households,
  payments,
  publicSite,
  seatingConstraints,
  songRequests,
  tables,
  tasks,
  venues,
} from "@/db/schema";
import {
  computeBudget,
  marginalAdultCents,
  marginalChildCents,
} from "@/lib/budget";
import { daysUntilNZ, todayNZ } from "@/lib/dates";
import { projectCashflow } from "@/lib/projection";
import { getSettings } from "@/lib/queries";
import { countAttending, householdStatus } from "@/lib/rsvp-summary";
import { ToolProblem, id, money, tool } from "./tool";

/**
 * What Claude may read. The numbers come from the same modules the pages
 * use, so it can never quote a total the planner disagrees with.
 *
 * Columns are named one by one rather than selected whole, because some
 * tables here hold credentials: a household's invite link lets anybody
 * reply as them. `surface.test.ts` keeps those out.
 */

/** "14:30:00" as stored, "14:30" as said and as the update tools take it. */
const hhmm = (time: string | null) => time?.slice(0, 5) ?? null;

const guestColumns = {
  id: guests.id,
  firstName: guests.firstName,
  lastName: guests.lastName,
  side: guests.side,
  ageBracket: guests.ageBracket,
  rsvpStatus: guests.rsvpStatus,
  dietaryNotes: guests.dietaryNotes,
  householdId: guests.householdId,
  household: households.name,
  tableId: guests.tableId,
  table: tables.name,
};

export function registerReadTools(server: McpServer): void {
  tool(server, "read", "get_overview", {
    title: "Wedding overview",
    description:
      "Where everything stands: the date and days to go, replies, what the wedding costs for the guests who have said yes (not those yet to reply), whether the savings plan covers every payment on time, overdue payments and open tasks.",
    input: {},
  }, async () => {
    const [settings, picture, guestRows, openTasks] = await Promise.all([
      getSettings(),
      loadMoneyPicture(),
      db
        .select({ ageBracket: guests.ageBracket, rsvpStatus: guests.rsvpStatus })
        .from(guests),
      db.select({ dueDate: tasks.dueDate }).from(tasks).where(eq(tasks.done, false)),
    ]);
    const today = todayNZ();
    const having = (status: string) =>
      guestRows.filter((g) => g.rsvpStatus === status).length;
    return {
      today,
      weddingDate: settings.weddingDate,
      daysToGo: settings.weddingDate === null ? null : daysUntilNZ(settings.weddingDate),
      sides: { a: settings.partnerAName, b: settings.partnerBName },
      guests: {
        invited: guestRows.length,
        attending: countAttending(guestRows),
        declined: having("declined"),
        yetToReply: having("pending"),
      },
      money: {
        budgetTotal: money(picture.modelledCents),
        pricedFor: picture.counts,
        paymentsScheduled: money(picture.scheduledCents),
        notYetScheduled: money(picture.unscheduledCents),
        savings: picture.savings && {
          plannedMonthly: money(picture.savings.plannedMonthlyCents),
          neededMonthly: money(picture.savings.requiredMonthlyCents),
          firstDayShort: picture.savings.firstShortDate,
          paymentsNoMonthlyPlanCanReach: picture.savings.unreachableCount,
        },
        overduePayments: {
          count: picture.overdue.count,
          total: money(picture.overdue.cents),
        },
      },
      tasks: {
        open: openTasks.length,
        overdue: openTasks.filter((t) => t.dueDate !== null && t.dueDate < today).length,
      },
    };
  });

  tool(server, "read", "list_guests", {
    title: "List guests",
    description:
      "Guests with their household, reply, dietary notes and table. Filters combine.",
    input: {
      search: z.string().trim().min(1).max(100).optional().describe("Part of a guest or household name"),
      rsvpStatus: z.enum(["pending", "attending", "declined"]).optional(),
      side: z.enum(["a", "b", "both"]).optional(),
      hasDietaryNotes: z.boolean().optional(),
      seated: z.boolean().optional().describe("false for guests with no table yet"),
    },
  }, async (filter) => {
    const where: (SQL | undefined)[] = [];
    if (filter.search !== undefined) {
      const like = `%${filter.search.replace(/[\\%_]/g, "\\$&")}%`;
      where.push(
        or(
          // Joined, or "Ana Smith" would be in neither column.
          ilike(sql`${guests.firstName} || ' ' || ${guests.lastName}`, like),
          ilike(households.name, like),
        ),
      );
    }
    if (filter.rsvpStatus) where.push(eq(guests.rsvpStatus, filter.rsvpStatus));
    if (filter.side) where.push(eq(guests.side, filter.side));
    if (filter.hasDietaryNotes !== undefined) {
      where.push((filter.hasDietaryNotes ? isNotNull : isNull)(guests.dietaryNotes));
    }
    if (filter.seated !== undefined) {
      where.push((filter.seated ? isNotNull : isNull)(guests.tableId));
    }
    const rows = await db
      .select(guestColumns)
      .from(guests)
      .innerJoin(households, eq(guests.householdId, households.id))
      .leftJoin(tables, eq(guests.tableId, tables.id))
      .where(and(...where))
      .orderBy(asc(households.name), asc(guests.id));
    return { count: rows.length, guests: rows };
  });

  tool(server, "read", "list_households", {
    title: "List households",
    description:
      "Households, the unit of invitation: address, invite stage, who is in each, whether they have replied, and the message and songs they sent (fromGuest). Use status to find who to chase.",
    input: {
      status: z
        .enum(["replied", "partial", "not_replied", "no_link", "empty"])
        .optional()
        .describe("partial: some of them have replied. no_link: no invitation link made yet."),
    },
  }, async ({ status }) => {
    const [householdRows, guestRows, songs] = await Promise.all([
      db
        .select({
          id: households.id,
          name: households.name,
          address: households.address,
          inviteStage: households.inviteStage,
          notes: households.notes,
          respondedAt: households.rsvpRespondedAt,
          message: households.rsvpMessage,
          hasLink: isNotNull(households.inviteToken).mapWith(Boolean),
        })
        .from(households)
        .orderBy(asc(households.name)),
      db
        .select({
          id: guests.id,
          householdId: guests.householdId,
          firstName: guests.firstName,
          lastName: guests.lastName,
          ageBracket: guests.ageBracket,
          rsvpStatus: guests.rsvpStatus,
        })
        .from(guests)
        .orderBy(asc(guests.id)),
      db
        .select({
          householdId: songRequests.householdId,
          title: songRequests.title,
          artist: songRequests.artist,
        })
        .from(songRequests)
        .orderBy(asc(songRequests.id)),
    ]);
    const list = householdRows
      .map(({ hasLink, message, respondedAt, ...household }) => {
        const members = guestRows.filter((g) => g.householdId === household.id);
        return {
          ...household,
          status: householdStatus({
            id: household.id,
            name: household.name,
            // It only asks whether there is one.
            inviteToken: hasLink ? "yes" : null,
            respondedAt,
            guests: members,
          }),
          respondedAt,
          guests: members.map((g) => ({
            id: g.id,
            name: `${g.firstName} ${g.lastName}`,
            ageBracket: g.ageBracket,
            rsvpStatus: g.rsvpStatus,
          })),
          fromGuest: {
            message,
            songs: songs
              .filter((s) => s.householdId === household.id)
              .map(({ title, artist }) => ({ title, artist })),
          },
        };
      })
      .filter((household) => status === undefined || household.status === status);
    return { count: list.length, households: list };
  });

  tool(server, "read", "get_budget", {
    title: "Budget",
    description:
      "Every budget line with its cost, tiers and each partner's priority (1-5), the total, and what one more adult or child adds. Prices only the guests who have said yes, not those yet to reply, unless given a scenario or a guest count to try.",
    input: {
      scenarioId: id.optional().describe("A saved scenario; ids are in the answer"),
      adults: z.number().int().min(0).max(1000).optional().describe("Try a different count"),
      children: z.number().int().min(0).max(1000).optional().describe("Try a different count"),
    },
  }, async (input) => {
    const [items, scenarios] = await Promise.all([loadBudgetItems(), loadScenarios()]);
    const scenario = scenarios.find((s) => s.id === input.scenarioId);
    if (input.scenarioId !== undefined && scenario === undefined) {
      throw new ToolProblem(`There is no scenario ${input.scenarioId}`);
    }
    const base = scenario ? scenarioCounts(scenario) : await countsFromGuestList();
    const counts = {
      adults: input.adults ?? base.adults,
      children: input.children ?? base.children,
    };
    const budget = computeBudget(items, scenario ? scenarioChoiceMap(scenario) : new Map(), counts);
    return {
      scenario: scenario?.name ?? null,
      pricedFor: counts,
      total: money(budget.totalCents),
      perGuest: money(budget.perGuestCents),
      oneMoreAdult: money(marginalAdultCents(budget)),
      oneMoreChild: money(marginalChildCents(budget)),
      lines: budget.lines.map((line) => ({
        id: line.item.id,
        category: line.item.category,
        name: line.item.name,
        total: money(line.totalCents),
        fixed: money(line.fixedCents),
        perAdult: money(line.perAdultCents),
        perChild: money(line.perChildCents),
        tier: line.option?.label ?? null,
        excluded: line.excluded,
        priorityA: line.item.priorityA,
        priorityB: line.item.priorityB,
        notes: line.item.notes,
        tiers: line.item.options.map((o) => ({
          label: o.label,
          fixed: money(o.fixedCostCents),
          perAdult: money(o.perHeadCostCents),
          perChild: money(o.perChildCostCents),
        })),
      })),
      scenarios: scenarios.map((s) => ({
        id: s.id,
        name: s.name,
        adults: s.adultCount,
        children: s.childCount,
        notes: s.notes,
      })),
    };
  });

  tool(server, "read", "get_savings", {
    title: "Payments and savings",
    description:
      "Every payment and contribution with ids, and the projected balance day by day to the wedding on the current savings plan, including the first day it would fall short.",
    input: {},
  }, async () => {
    const [settings, paymentRows, contributionRows] = await Promise.all([
      getSettings(),
      db
        .select({
          id: payments.id,
          budgetItemId: payments.budgetItemId,
          for: budgetItems.name,
          amountCents: payments.amountCents,
          dueDate: payments.dueDate,
          paidDate: payments.paidDate,
          notes: payments.notes,
        })
        .from(payments)
        .innerJoin(budgetItems, eq(payments.budgetItemId, budgetItems.id))
        .orderBy(asc(payments.dueDate), asc(payments.id)),
      db.select().from(contributions).orderBy(asc(contributions.date), asc(contributions.id)),
    ]);
    const projection =
      settings.weddingDate === null
        ? null
        : projectCashflow({
            today: todayNZ(),
            weddingDate: settings.weddingDate,
            contributions: contributionRows,
            payments: paymentRows.map((p) => ({ ...p, label: p.for })),
            monthlyContributionCents: settings.monthlyContributionCents,
            contributionDayOfMonth: settings.contributionDayOfMonth,
          });
    return {
      plan: {
        monthly: money(settings.monthlyContributionCents),
        dayOfMonth: settings.contributionDayOfMonth,
      },
      projection: projection && {
        balanceNow: money(projection.openingBalanceCents),
        stillToPay: money(projection.outstandingCents),
        balanceAtWedding: money(projection.closingBalanceCents),
        lowest: { balance: money(projection.lowestBalanceCents), date: projection.lowestDate },
        firstDayShort: projection.firstNegativeDate,
        events: projection.events.map((e) => ({
          date: e.date,
          what: e.label,
          amount: money(e.amountCents),
          balanceAfter: money(e.balanceAfterCents),
        })),
      },
      payments: paymentRows.map(({ amountCents, ...p }) => ({ ...p, amount: money(amountCents) })),
      contributions: contributionRows.map(({ amountCents, ...c }) => ({
        ...c,
        amount: money(amountCents),
      })),
    };
  });

  tool(server, "read", "list_tasks", {
    title: "List tasks",
    description:
      "The to-do timeline, soonest first. needsConfirmation means the due date is a placeholder somebody still has to check.",
    input: {
      includeDone: z.boolean().optional().describe("Off unless asked for"),
      owner: z.enum(["a", "b", "both"]).optional(),
    },
  }, async ({ includeDone, owner }) => {
    const rows = await db
      .select()
      .from(tasks)
      .where(
        and(
          includeDone ? undefined : eq(tasks.done, false),
          owner ? eq(tasks.owner, owner) : undefined,
        ),
      )
      .orderBy(asc(tasks.dueDate), asc(tasks.id));
    return { today: todayNZ(), count: rows.length, tasks: rows };
  });

  tool(server, "read", "get_run_sheet", {
    title: "Run sheet",
    description:
      "The day itself, moment by moment, and the suppliers and helpers each moment goes to. guestVisible moments are also the programme on the public invitation.",
    input: {},
  }, async () => {
    const { items, recipients } = await loadRunSheet();
    return {
      items: items.map((item) => ({
        ...item,
        startTime: hhmm(item.startTime),
        endTime: hhmm(item.endTime),
      })),
      recipients,
    };
  });

  tool(server, "read", "get_seating", {
    title: "Seating",
    description:
      "Tables with who is at each and the seats left, everyone still without one (declined guests left out), and the rules about who should or should not sit together (weight 1-10).",
    input: {},
  }, async () => {
    const [tableRows, guestRows, rules] = await Promise.all([
      db.select().from(tables).orderBy(asc(tables.id)),
      db
        .select({
          id: guests.id,
          firstName: guests.firstName,
          lastName: guests.lastName,
          rsvpStatus: guests.rsvpStatus,
          tableId: guests.tableId,
        })
        .from(guests)
        .where(ne(guests.rsvpStatus, "declined"))
        .orderBy(asc(guests.id)),
      db.select().from(seatingConstraints).orderBy(asc(seatingConstraints.id)),
    ]);
    const people = guestRows.map((g) => ({
      id: g.id,
      name: `${g.firstName} ${g.lastName}`,
      rsvpStatus: g.rsvpStatus,
      tableId: g.tableId,
    }));
    const at = (tableId: number | null) =>
      people
        .filter((p) => p.tableId === tableId)
        .map(({ id, name, rsvpStatus }) => ({ id, name, rsvpStatus }));
    return {
      tables: tableRows.map((table) => {
        const seated = at(table.id);
        return { ...table, seatsLeft: table.capacity - seated.length, guests: seated };
      }),
      unseated: at(null),
      rules: rules.map((r) => ({
        kind: r.kind,
        weight: r.weight,
        guestIds: [r.guestAId, r.guestBId],
      })),
    };
  });

  tool(server, "read", "list_venues", {
    title: "List venues",
    description:
      "Venues considered, with capacity, prices, availability and notes. A null is something nobody has found out yet. Leave status out for the ones still in the running.",
    input: {
      status: z.enum(["considering", "shortlisted", "booked", "ruled_out"]).optional(),
    },
  }, async ({ status }) => {
    const rows = await db
      .select()
      .from(venues)
      .where(status ? eq(venues.status, status) : ne(venues.status, "ruled_out"))
      .orderBy(asc(venues.name));
    return {
      count: rows.length,
      venues: rows.map(
        ({
          hireFixedCostCents,
          perHeadCostCents,
          perChildCostCents,
          minimumSpendCents,
          curfew,
          ...venue
        }) => ({
          ...venue,
          curfew: hhmm(curfew),
          hire: money(hireFixedCostCents),
          perAdult: money(perHeadCostCents),
          perChild: money(perChildCostCents),
          minimumSpend: money(minimumSpendCents),
        }),
      ),
    };
  });

  tool(server, "read", "get_invitation", {
    title: "Invitation wording",
    description:
      "What the public invitation tells guests: venue, times, dress code, gifts, travel, reply-by date and the questions and answers. Read only; it is edited in the planner.",
    input: {},
  }, async () => {
    const [[site], faq] = await Promise.all([
      db.select().from(publicSite).limit(1),
      db.select().from(faqItems).orderBy(asc(faqItems.sortOrder), asc(faqItems.id)),
    ]);
    return {
      site: site
        ? { ...site, arrivalTime: hhmm(site.arrivalTime), ceremonyTime: hhmm(site.ceremonyTime) }
        : null,
      faq,
    };
  });
}
