import type { McpServer, ToolAnnotations } from "@modelcontextprotocol/server";
import { z } from "zod";
import { formatCents, parseDollarsToCents } from "@/lib/money";

/**
 * One way to define a tool, so that every one of them answers the same
 * way and fails the same way.
 *
 * This is a render boundary like any page: money leaves here as
 * "$1,234.50" and arrives as dollars, and is integer cents in between.
 * A model handed `450000` and asked what it costs will sooner or later
 * say four hundred and fifty thousand dollars.
 */

/** Something Claude can put right itself, said in words it can act on. */
export class ToolProblem extends Error {}

type Kind = "read" | "add" | "update";

const ANNOTATIONS: Record<Kind, ToolAnnotations> = {
  read: { readOnlyHint: true, openWorldHint: false },
  add: { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false },
  // Nothing is deleted, but the old value is gone, so Claude should ask.
  update: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false },
};

export function tool<Shape extends z.ZodRawShape>(
  server: McpServer,
  kind: Kind,
  name: string,
  config: { title: string; description: string; input: Shape },
  run: (input: z.output<z.ZodObject<Shape>>) => Promise<unknown>,
): void {
  // Strict, so a misspelt field is an error rather than a change that
  // quietly did not happen.
  const inputSchema: z.ZodObject<Shape, z.core.$strict> = z.strictObject(config.input);
  server.registerTool(
    name,
    {
      title: config.title,
      description: config.description,
      inputSchema,
      annotations: { title: config.title, ...ANNOTATIONS[kind] },
    },
    async (input) => {
      try {
        const result = await run(input as z.output<z.ZodObject<Shape>>);
        return { content: [{ type: "text", text: JSON.stringify(result) }] };
      } catch (error) {
        return {
          content: [{ type: "text", text: explain(name, error) }],
          isError: true,
        };
      }
    },
  );
}

function explain(name: string, error: unknown): string {
  if (error instanceof ToolProblem) return error.message;
  // Postgres refusing a foreign key: an id that points at nothing.
  if (postgresCode(error) === "23503") {
    return "One of those ids does not exist. Look it up again and retry.";
  }
  console.error(`[mcp] ${name} failed`, error);
  return "The planner could not do that. Nothing was changed.";
}

function postgresCode(error: unknown): unknown {
  if (typeof error !== "object" || error === null) return undefined;
  if ("code" in error) return error.code;
  return "cause" in error ? postgresCode(error.cause) : undefined;
}

export function money(cents: number): string;
export function money(cents: number | null): string | null;
export function money(cents: number | null): string | null {
  return cents === null ? null : formatCents(cents);
}

/* ------------------------------------------------------------ input fields */

export const id = z.number().int().positive().max(2_147_483_647);
export const text = z.string().trim().min(1).max(4000);
export const date = z.iso.date().describe("YYYY-MM-DD");
export const time = z
  .string()
  .regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use a 24-hour time like 14:30");

/** Dollars as typed, "1250" or "1,250.50". Never cents. */
export const dollars = z
  .string()
  .regex(/^\$?[\d,]{1,12}(\.\d{1,2})?$/, 'Use a dollar amount like "1250.50"')
  .describe('NZ dollars as a string, like "1250.50"');

/** Undefined and null pass through: "leave it alone" and "clear it". */
export function toCents(value: string): number;
export function toCents(value: string | null | undefined): number | null | undefined;
export function toCents(value: string | null | undefined) {
  if (value === undefined || value === null) return value;
  const cents = parseDollarsToCents(value);
  // The columns are 32-bit integers.
  if (cents === null || cents > 2_147_483_647) {
    throw new ToolProblem(`"${value}" is not a dollar amount this can store`);
  }
  return cents;
}

/** For amounts where nothing is not an amount: a payment, a contribution. */
export function toPositiveCents(value: string): number {
  const cents = toCents(value);
  if (cents === 0) throw new ToolProblem("The amount has to be more than zero");
  return cents;
}
