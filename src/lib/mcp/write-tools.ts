import type { McpServer } from "@modelcontextprotocol/server";
import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import {
  budgetItems,
  contributions,
  guests,
  households,
  payments,
  runSheetItemRecipients,
  runSheetItems,
  tasks,
} from "@/db/schema";
import {
  ToolProblem,
  date,
  dollars,
  id,
  money,
  text,
  time,
  toCents,
  toPositiveCents,
  tool,
} from "./tool";

/**
 * What Claude may change: add a record, or change fields on one.
 *
 * There is no delete here, on purpose, and `surface.test.ts` holds it to
 * that. A delete in the planner is permanent, and one made by a model
 * that misread a sentence would be found out about in March. The same
 * thinking is why every update answers with the record as it was: the
 * conversation is the only undo there is.
 *
 * The rules match the planner's own forms (`src/app/admin/**\/actions.ts`).
 */

/** Optional on the way in, and null means empty it. */
const clearable = <T extends z.ZodType>(field: T) => field.nullable().optional();

/** The planner's pages are not cached, but an open tab's copy of one is. */
function changed() {
  revalidatePath("/admin", "layout");
}

function found<T>(row: T | undefined, what: string, rowId: number): T {
  if (row === undefined) throw new ToolProblem(`There is no ${what} with id ${rowId}`);
  return row;
}

function somethingToChange(fields: Record<string, unknown>): void {
  if (Object.values(fields).every((value) => value === undefined)) {
    throw new ToolProblem("Send at least one field to change");
  }
}

export function registerWriteTools(server: McpServer): void {
  /* ---------------------------------------------------------------- guests */

  const guestColumns = {
    id: guests.id,
    householdId: guests.householdId,
    firstName: guests.firstName,
    lastName: guests.lastName,
    side: guests.side,
    ageBracket: guests.ageBracket,
    rsvpStatus: guests.rsvpStatus,
    dietaryNotes: guests.dietaryNotes,
    tableId: guests.tableId,
  };
  const guestExtras = {
    ageBracket: z.enum(["adult", "child", "infant"]).optional(),
    rsvpStatus: z.enum(["pending", "attending", "declined"]).optional(),
    dietaryNotes: clearable(text),
    tableId: clearable(id).describe("Seats them; null takes them off their table"),
  };

  tool(server, "add", "add_guest", {
    title: "Add a guest",
    description: "Add a guest to a household. Add the household first if it is new.",
    input: {
      householdId: id,
      firstName: text,
      lastName: text,
      side: z.enum(["a", "b", "both"]),
      ...guestExtras,
    },
  }, async (input) => {
    const [added] = await db.insert(guests).values(input).returning(guestColumns);
    changed();
    return { added };
  });

  tool(server, "update", "update_guest", {
    title: "Update a guest",
    description: "Change a guest's details, reply, dietary notes, household or table.",
    input: {
      id,
      householdId: id.optional(),
      firstName: text.optional(),
      lastName: text.optional(),
      side: z.enum(["a", "b", "both"]).optional(),
      ...guestExtras,
    },
  }, async ({ id: rowId, ...fields }) => {
    somethingToChange(fields);
    const result = await db.transaction(async (tx) => {
      const [before] = await tx.select(guestColumns).from(guests).where(eq(guests.id, rowId)).for("update");
      found(before, "guest", rowId);
      const [after] = await tx.update(guests).set(fields).where(eq(guests.id, rowId)).returning(guestColumns);
      return { before, after };
    });
    changed();
    return result;
  });

  /* ------------------------------------------------------------ households */

  const householdColumns = {
    id: households.id,
    name: households.name,
    address: households.address,
    inviteStage: households.inviteStage,
    notes: households.notes,
  };
  const householdExtras = {
    address: clearable(text),
    inviteStage: z
      .enum(["not_invited", "save_the_date", "invited", "confirmed"])
      .optional()
      .describe("A record of where things are up to. Changing it sends nothing."),
    notes: clearable(text),
  };

  tool(server, "add", "add_household", {
    title: "Add a household",
    description: "Add a household. Its invitation link is made in the planner, not here.",
    input: { name: text, ...householdExtras },
  }, async (input) => {
    const [added] = await db.insert(households).values(input).returning(householdColumns);
    changed();
    return { added };
  });

  tool(server, "update", "update_household", {
    title: "Update a household",
    description: "Change a household's name, address, invite stage or notes.",
    input: { id, name: text.optional(), ...householdExtras },
  }, async ({ id: rowId, ...fields }) => {
    somethingToChange(fields);
    const result = await db.transaction(async (tx) => {
      const [before] = await tx.select(householdColumns).from(households).where(eq(households.id, rowId)).for("update");
      found(before, "household", rowId);
      const [after] = await tx.update(households).set(fields).where(eq(households.id, rowId)).returning(householdColumns);
      return { before, after };
    });
    changed();
    return result;
  });

  /* ----------------------------------------------------------------- tasks */

  const taskExtras = {
    dueDate: clearable(date),
    owner: z.enum(["a", "b", "both"]).optional(),
    category: clearable(text),
    notes: clearable(text),
    needsConfirmation: z.boolean().optional().describe("The due date is a guess to be checked"),
    done: z.boolean().optional(),
  };

  tool(server, "add", "add_task", {
    title: "Add a task",
    description: "Add a task to the timeline. Belongs to both partners unless told otherwise.",
    input: { title: text, ...taskExtras },
  }, async (input) => {
    const [added] = await db.insert(tasks).values(input).returning();
    changed();
    return { added };
  });

  tool(server, "update", "update_task", {
    title: "Update a task",
    description: "Tick a task off, move its date, or change its details.",
    input: { id, title: text.optional(), ...taskExtras },
  }, async ({ id: rowId, ...fields }) => {
    somethingToChange(fields);
    const result = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(tasks).where(eq(tasks.id, rowId)).for("update");
      found(before, "task", rowId);
      const [after] = await tx.update(tasks).set(fields).where(eq(tasks.id, rowId)).returning();
      return { before, after };
    });
    changed();
    return result;
  });

  /* -------------------------------------------------------------- payments */

  const paymentView = ({ amountCents, ...p }: typeof payments.$inferSelect) => ({
    ...p,
    amount: money(amountCents),
  });

  tool(server, "add", "add_payment", {
    title: "Schedule a payment",
    description:
      "Record a payment against a budget line. This only keeps the record; it does not pay anybody.",
    input: {
      budgetItemId: id.describe("From get_budget"),
      amount: dollars,
      dueDate: date,
      paidDate: clearable(date),
      notes: clearable(text),
    },
  }, async ({ amount, ...input }) => {
    const [added] = await db
      .insert(payments)
      .values({ ...input, amountCents: toPositiveCents(amount) })
      .returning();
    changed();
    return { added: paymentView(added) };
  });

  tool(server, "update", "update_payment", {
    title: "Update a payment",
    description:
      "Change a payment, or mark it paid by setting paidDate (null marks it unpaid). Only the record changes; no money moves.",
    input: {
      id,
      budgetItemId: id.optional(),
      amount: dollars.optional(),
      dueDate: date.optional(),
      paidDate: clearable(date),
      notes: clearable(text),
    },
  }, async ({ id: rowId, amount, ...rest }) => {
    const fields = {
      ...rest,
      amountCents: amount === undefined ? undefined : toPositiveCents(amount),
    };
    somethingToChange(fields);
    const result = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(payments).where(eq(payments.id, rowId)).for("update");
      found(before, "payment", rowId);
      const [after] = await tx.update(payments).set(fields).where(eq(payments.id, rowId)).returning();
      return { before: paymentView(before), after: paymentView(after) };
    });
    changed();
    return result;
  });

  /* --------------------------------------------------------- contributions */

  const contributionView = ({ amountCents, ...c }: typeof contributions.$inferSelect) => ({
    ...c,
    amount: money(amountCents),
  });

  tool(server, "add", "add_contribution", {
    title: "Record a contribution",
    description:
      "Record money put into the wedding savings, or a one-off expected on a future date. The regular monthly saving is already counted.",
    input: { date, amount: dollars, source: text.describe("Where it came from"), notes: clearable(text) },
  }, async ({ amount, ...input }) => {
    const [added] = await db
      .insert(contributions)
      .values({ ...input, amountCents: toPositiveCents(amount) })
      .returning();
    changed();
    return { added: contributionView(added) };
  });

  tool(server, "update", "update_contribution", {
    title: "Update a contribution",
    description: "Change a recorded contribution's date, amount, source or notes.",
    input: {
      id,
      date: date.optional(),
      amount: dollars.optional(),
      source: text.optional(),
      notes: clearable(text),
    },
  }, async ({ id: rowId, amount, ...rest }) => {
    const fields = {
      ...rest,
      amountCents: amount === undefined ? undefined : toPositiveCents(amount),
    };
    somethingToChange(fields);
    const result = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(contributions).where(eq(contributions.id, rowId)).for("update");
      found(before, "contribution", rowId);
      const [after] = await tx.update(contributions).set(fields).where(eq(contributions.id, rowId)).returning();
      return { before: contributionView(before), after: contributionView(after) };
    });
    changed();
    return result;
  });

  /* ---------------------------------------------------------- budget lines */

  const priority = z.number().int().min(1).max(5).optional().describe("1-5, 5 matters most");
  const budgetExtras = {
    fixedCost: dollars.optional(),
    perAdultCost: dollars.optional(),
    perChildCost: clearable(dollars).describe("null charges children the adult rate"),
    priorityA: priority,
    priorityB: priority,
    notes: clearable(text),
  };
  const budgetCosts = (input: {
    fixedCost?: string;
    perAdultCost?: string;
    perChildCost?: string | null;
  }) => ({
    fixedCostCents: input.fixedCost === undefined ? undefined : toCents(input.fixedCost),
    perHeadCostCents: input.perAdultCost === undefined ? undefined : toCents(input.perAdultCost),
    perChildCostCents: toCents(input.perChildCost),
  });
  const budgetView = ({
    fixedCostCents,
    perHeadCostCents,
    perChildCostCents,
    ...item
  }: typeof budgetItems.$inferSelect) => ({
    ...item,
    fixedCost: money(fixedCostCents),
    perAdultCost: money(perHeadCostCents),
    perChildCost: money(perChildCostCents),
  });

  tool(server, "add", "add_budget_item", {
    title: "Add a budget line",
    description:
      "Add a budget line. Its cost is fixedCost plus perAdultCost for each adult and perChildCost for each child; infants are free.",
    input: { category: text.describe("Reuse one from get_budget where it fits"), name: text, ...budgetExtras },
  }, async ({ fixedCost, perAdultCost, perChildCost, ...rest }) => {
    const [added] = await db
      .insert(budgetItems)
      .values({ ...rest, ...budgetCosts({ fixedCost, perAdultCost, perChildCost }) })
      .returning();
    changed();
    return { added: budgetView(added) };
  });

  tool(server, "update", "update_budget_item", {
    title: "Update a budget line",
    description:
      "Change a budget line's base costs, name, priorities or notes. Tiers and scenarios are edited in the planner.",
    input: { id, category: text.optional(), name: text.optional(), ...budgetExtras },
  }, async ({ id: rowId, fixedCost, perAdultCost, perChildCost, ...rest }) => {
    const fields = { ...rest, ...budgetCosts({ fixedCost, perAdultCost, perChildCost }) };
    somethingToChange(fields);
    const result = await db.transaction(async (tx) => {
      const [before] = await tx.select().from(budgetItems).where(eq(budgetItems.id, rowId)).for("update");
      found(before, "budget line", rowId);
      const [after] = await tx.update(budgetItems).set(fields).where(eq(budgetItems.id, rowId)).returning();
      return { before: budgetView(before), after: budgetView(after) };
    });
    changed();
    return result;
  });

  /* ------------------------------------------------------------- run sheet */

  const runSheetExtras = {
    endTime: clearable(time).describe("null for a moment rather than a stretch"),
    detail: clearable(text).describe("For suppliers; guests never see it"),
    location: clearable(text),
    lead: clearable(text).describe("Who is running this moment"),
    recipientIds: z
      .array(id)
      .max(100)
      .optional()
      .describe("Whose sheet it goes on, from get_run_sheet. Replaces the whole list."),
  };

  /** Both as "HH:MM", because Postgres hands back "14:30:00". */
  const endsAfterItStarts = (start: string, end: string | null) => {
    if (end !== null && end.slice(0, 5) < start.slice(0, 5)) {
      throw new ToolProblem("It cannot finish before it starts");
    }
  };

  tool(server, "add", "add_run_sheet_item", {
    title: "Add to the run sheet",
    description:
      "Add a moment to the day's run sheet. It starts hidden from guests; showing it on the invitation is done in the planner.",
    input: { startTime: time, title: text, ...runSheetExtras },
  }, async ({ recipientIds, ...input }) => {
    endsAfterItStarts(input.startTime, input.endTime ?? null);
    const added = await db.transaction(async (tx) => {
      const [item] = await tx.insert(runSheetItems).values(input).returning();
      const to = [...new Set(recipientIds ?? [])];
      if (to.length > 0) {
        await tx
          .insert(runSheetItemRecipients)
          .values(to.map((recipientId) => ({ itemId: item.id, recipientId })));
      }
      return { ...item, recipientIds: to };
    });
    changed();
    return { added };
  });

  tool(server, "update", "update_run_sheet_item", {
    title: "Update the run sheet",
    description:
      "Change a moment on the run sheet. If it is guestVisible, its times, title and location are also what guests read on the invitation, so check with the user before changing those.",
    input: { id, startTime: time.optional(), title: text.optional(), ...runSheetExtras },
  }, async ({ id: rowId, recipientIds, ...fields }) => {
    somethingToChange({ ...fields, recipientIds });
    const result = await db.transaction(async (tx) => {
      const [row] = await tx.select().from(runSheetItems).where(eq(runSheetItems.id, rowId)).for("update");
      const before = found(row, "run sheet item", rowId);
      const wasTo = (
        await tx
          .select({ id: runSheetItemRecipients.recipientId })
          .from(runSheetItemRecipients)
          .where(eq(runSheetItemRecipients.itemId, rowId))
      ).map((r) => r.id);

      endsAfterItStarts(
        fields.startTime ?? before.startTime,
        fields.endTime === undefined ? before.endTime : fields.endTime,
      );
      let after = before;
      if (Object.values(fields).some((value) => value !== undefined)) {
        [after] = await tx.update(runSheetItems).set(fields).where(eq(runSheetItems.id, rowId)).returning();
      }

      let nowTo = wasTo;
      if (recipientIds !== undefined) {
        nowTo = [...new Set(recipientIds)];
        // The list is replaced whole, as the planner's own form does. This
        // unticks names from a moment; it removes no record.
        await tx.delete(runSheetItemRecipients).where(eq(runSheetItemRecipients.itemId, rowId));
        if (nowTo.length > 0) {
          await tx
            .insert(runSheetItemRecipients)
            .values(nowTo.map((recipientId) => ({ itemId: rowId, recipientId })));
        }
      }
      return {
        before: { ...before, recipientIds: wasTo },
        after: { ...after, recipientIds: nowTo },
      };
    });
    changed();
    return result;
  });
}
