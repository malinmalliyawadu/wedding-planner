import { describe, expect, it } from "vitest";
import {
  TOKEN_LENGTH,
  inviteTokenFromLink,
  inviteUrl,
  isInviteTokenShape,
  newInviteToken,
} from "./invite-token";

describe("newInviteToken", () => {
  it("is the declared length", () => {
    expect(newInviteToken()).toHaveLength(TOKEN_LENGTH);
  });

  it("never emits a confusable character", () => {
    // The pairs that break transcription: i/l/1 and o/0.
    const banned = /[il1o]/;
    for (let i = 0; i < 500; i++) {
      expect(newInviteToken()).not.toMatch(banned);
    }
  });

  it("uses the whole alphabet rather than a biased slice", () => {
    const seen = new Set<string>();
    for (let i = 0; i < 500; i++) {
      for (const char of newInviteToken()) seen.add(char);
    }
    expect(seen.size).toBe(32);
  });

  it("does not repeat", () => {
    const tokens = new Set(
      Array.from({ length: 2000 }, () => newInviteToken()),
    );
    expect(tokens.size).toBe(2000);
  });

  it("produces tokens its own validator accepts", () => {
    for (let i = 0; i < 200; i++) {
      expect(isInviteTokenShape(newInviteToken())).toBe(true);
    }
  });
});

describe("isInviteTokenShape", () => {
  it("rejects the wrong length", () => {
    expect(isInviteTokenShape("abc")).toBe(false);
    expect(isInviteTokenShape("a".repeat(TOKEN_LENGTH + 1))).toBe(false);
    expect(isInviteTokenShape("")).toBe(false);
  });

  it("rejects characters outside the alphabet", () => {
    // Uppercase, the excluded letters, and anything that would need escaping
    // in a path segment.
    for (const bad of ["A", "i", "l", "o", "1", "-", "/", ".", "%"]) {
      expect(isInviteTokenShape(bad + "a".repeat(TOKEN_LENGTH - 1))).toBe(false);
    }
  });

  it("is not fooled by a valid token with something appended", () => {
    expect(isInviteTokenShape(`${newInviteToken()}/../../budget`)).toBe(false);
    expect(isInviteTokenShape(`${newInviteToken()}\n`)).toBe(false);
  });
});

describe("inviteUrl", () => {
  it("joins origin and token", () => {
    expect(inviteUrl("https://wedding.example.nz", "abcdefghjkmnpqrstuvw")).toBe(
      "https://wedding.example.nz/i/abcdefghjkmnpqrstuvw",
    );
  });

  it("does not double the slash when the origin carries one", () => {
    expect(inviteUrl("https://wedding.example.nz/", "abcdefghjkmnpqrstuvw")).toBe(
      "https://wedding.example.nz/i/abcdefghjkmnpqrstuvw",
    );
  });
});

describe("inviteTokenFromLink", () => {
  const token = "abcdefghjkmnpqrstuvw";

  it("reads the token back out of the link a household is sent", () => {
    expect(inviteTokenFromLink(inviteUrl("https://wedding.example.nz", token))).toBe(token);
  });

  it("takes any page of the invitation, however it was scanned", () => {
    for (const rest of ["/", "/photos", "/dance-floor", "?from=card", "#rsvp"]) {
      expect(inviteTokenFromLink(` https://wedding.example.nz/i/${token}${rest}\n`)).toBe(token);
    }
  });

  it("finds nobody in the site's other codes", () => {
    // The venue's dance floor code is the same picture for every guest,
    // and a booth session's link names a photograph, not a person.
    expect(inviteTokenFromLink(`https://wedding.example.nz/i/dance/${token}`)).toBeNull();
    expect(inviteTokenFromLink(`https://wedding.example.nz/i/booth/${token}`)).toBeNull();
    expect(inviteTokenFromLink("https://wedding.example.nz/")).toBeNull();
  });

  it("finds nobody in anything that is not a link", () => {
    for (const text of ["", token, "WIFI:S:marquee;P:secret;;", `/i/${token}`]) {
      expect(inviteTokenFromLink(text)).toBeNull();
    }
  });
});
