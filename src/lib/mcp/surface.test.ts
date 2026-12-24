import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { registerReadTools } from "./read-tools";
import { toCents, toPositiveCents, money } from "./tool";
import { registerWriteTools } from "./write-tools";

/**
 * What Claude can and cannot do, held to by reading the source, in the
 * manner of `no-private-imports.test.ts`: a promise the consent page
 * makes in words should not depend on somebody remembering it.
 */

const DIR = join(process.cwd(), "src/lib/mcp");
const source = (file: string) => readFileSync(join(DIR, file), "utf8");

afterEach(() => vi.restoreAllMocks());

describe("the tools", () => {
  it("are these and no others", () => {
    const names: Record<string, string[]> = { read: [], write: [] };
    const spy = vi.spyOn(McpServer.prototype, "registerTool");
    const server = new McpServer({ name: "test", version: "0" });
    registerReadTools(server);
    registerWriteTools(server);

    for (const [name, config] of spy.mock.calls as unknown as [
      string,
      { annotations: { readOnlyHint: boolean } },
    ][]) {
      names[config.annotations.readOnlyHint ? "read" : "write"].push(name);
    }
    expect(names.read).toEqual([
      "get_overview",
      "list_guests",
      "list_households",
      "get_budget",
      "get_savings",
      "list_tasks",
      "get_run_sheet",
      "get_seating",
      "list_venues",
      "get_invitation",
    ]);
    expect(names.write).toEqual([
      "add_guest",
      "update_guest",
      "add_household",
      "update_household",
      "add_task",
      "update_task",
      "add_payment",
      "update_payment",
      "add_contribution",
      "update_contribution",
      "add_budget_item",
      "update_budget_item",
      "add_run_sheet_item",
      "update_run_sheet_item",
    ]);
  });

  it("delete nothing but the ticks saying who a run sheet moment is for", () => {
    const deletes = ["read-tools.ts", "write-tools.ts"].flatMap(
      (file) => source(file).match(/\.delete\([^)]*\)/g) ?? [],
    );
    expect(deletes).toEqual([".delete(runSheetItemRecipients)"]);
    expect(source("read-tools.ts")).not.toMatch(/\.(insert|update)\(/);
  });

  it("never touch a credential", () => {
    for (const file of readdirSync(DIR).filter((f) => /tools?\.ts$/.test(f))) {
      expect(source(file)).not.toMatch(/admin(Sessions|Credentials|Challenges)|mcp(Codes|Tokens|Connections)|djFloor|shareCode|process\.env/);
    }
    // Whether a household has an invite link, never the link.
    expect(source("read-tools.ts").match(/households\.inviteToken/g)).toHaveLength(1);
    expect(source("read-tools.ts")).toContain("isNotNull(households.inviteToken)");
    expect(source("write-tools.ts")).not.toContain("inviteToken");
    // And never a whole household row, which would bring it along.
    expect(source("read-tools.ts")).not.toMatch(/\.select\(\)\s*\.from\((households|guests)\)/);
    expect(source("write-tools.ts")).not.toMatch(/\.select\(\)\s*\.from\((households|guests)\)/);
  });

  it("cannot publish anything to guests", () => {
    expect(source("write-tools.ts")).not.toMatch(/publicSite|faqItems|guestVisible:|guestNote:/);
  });
});

describe("money at this boundary", () => {
  it("goes in as dollars and comes out as dollars", () => {
    expect(toCents("1,250.50")).toBe(125_050);
    expect(money(125_050)).toBe("$1,250.50");
    expect(toCents(null)).toBeNull();
    expect(toCents(undefined)).toBeUndefined();
  });

  it("refuses what the column cannot hold, and a payment of nothing", () => {
    expect(() => toCents("99999999999")).toThrow(/not a dollar amount/);
    expect(() => toPositiveCents("0")).toThrow(/more than zero/);
  });
});
