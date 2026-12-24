import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RsvpGuest } from "@/lib/rsvp-summary";

const { rows } = vi.hoisted(() => ({ rows: [] as RsvpGuest[] }));

vi.mock("@/db", () => ({
  db: { select: () => ({ from: async () => rows }) },
}));

import { countsFromGuestList } from "./queries";

beforeEach(() => {
  rows.length = 0;
});

describe("countsFromGuestList", () => {
  it("counts only the guests who have said yes", async () => {
    rows.push(
      { ageBracket: "adult", rsvpStatus: "attending" },
      { ageBracket: "adult", rsvpStatus: "attending" },
      { ageBracket: "adult", rsvpStatus: "pending" },
      { ageBracket: "adult", rsvpStatus: "declined" },
      { ageBracket: "child", rsvpStatus: "attending" },
      { ageBracket: "child", rsvpStatus: "pending" },
      { ageBracket: "child", rsvpStatus: "declined" },
    );
    expect(await countsFromGuestList()).toEqual({ adults: 2, children: 1 });
  });

  it("leaves out infants, who are free", async () => {
    rows.push(
      { ageBracket: "adult", rsvpStatus: "attending" },
      { ageBracket: "infant", rsvpStatus: "attending" },
    );
    expect(await countsFromGuestList()).toEqual({ adults: 1, children: 0 });
  });

  it("is nobody until somebody says yes", async () => {
    rows.push({ ageBracket: "adult", rsvpStatus: "pending" });
    expect(await countsFromGuestList()).toEqual({ adults: 0, children: 0 });
  });
});
