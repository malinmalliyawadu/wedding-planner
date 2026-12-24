import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  REFRESH_GRACE_MS,
  callbackUrl,
  checkAuthorize,
  clientForRedirects,
  judgeRefresh,
  verifyPkce,
} from "./oauth-rules";

const CLAUDE = "https://claude.ai/api/mcp/auth_callback";
const RESOURCE = "https://wedding.test/api/mcp";
const verifier = "v".repeat(43);
const challenge = createHash("sha256").update(verifier).digest("base64url");

function query(overrides: Record<string, string | null> = {}): URLSearchParams {
  const params = new URLSearchParams({
    response_type: "code",
    client_id: "claude",
    redirect_uri: CLAUDE,
    code_challenge: challenge,
    code_challenge_method: "S256",
    resource: RESOURCE,
    state: "s1",
  });
  for (const [key, value] of Object.entries(overrides)) {
    if (value === null) params.delete(key);
    else params.set(key, value);
  }
  return params;
}

describe("clientForRedirects", () => {
  it("knows Claude and Claude Code", () => {
    expect(clientForRedirects([CLAUDE])?.id).toBe("claude");
    expect(clientForRedirects(["http://localhost:3118/callback"])?.id).toBe("claude-code");
    expect(
      clientForRedirects(["http://localhost/callback", "http://127.0.0.1:9/callback"])?.id,
    ).toBe("claude-code");
  });

  it.each([
    "https://claude.ai.evil.test/api/mcp/auth_callback",
    "https://claude.ai/api/mcp/auth_callback?next=https://evil.test",
    "https://claude.ai/api/mcp/auth_callback/../../../x",
    "http://claude.ai/api/mcp/auth_callback",
    "http://localhost.evil.test/callback",
    "http://localhost:80@evil.test/callback",
    "http://evil.test/callback",
    "https://localhost:3118/callback",
    "http://localhost:3118/callback#x",
    "http://localhost:3118/callback\n",
    "javascript:alert(1)",
    "",
  ])("refuses %j", (uri) => {
    expect(clientForRedirects([uri])).toBeNull();
  });

  it("refuses a good callback travelling with a bad one", () => {
    expect(clientForRedirects([CLAUDE, "https://evil.test/"])).toBeNull();
    expect(clientForRedirects([])).toBeNull();
  });
});

describe("checkAuthorize", () => {
  it("accepts what Claude sends", () => {
    expect(checkAuthorize(query(), RESOURCE)).toMatchObject({
      outcome: "ok",
      params: { redirectUri: CLAUDE, state: "s1", codeChallenge: challenge },
    });
    expect(checkAuthorize(query({ resource: null }), RESOURCE).outcome).toBe("ok");
  });

  it.each([
    { client_id: "someone" },
    { client_id: null },
    { redirect_uri: "https://evil.test/" },
    { redirect_uri: null },
    // Each client only to its own callback.
    { client_id: "claude-code" },
  ] as Record<string, string | null>[])("never redirects for %j", (overrides) => {
    expect(checkAuthorize(query(overrides), RESOURCE)).toEqual({ outcome: "refuse" });
  });

  it.each([
    [{ response_type: "token" }, "unsupported_response_type"],
    [{ code_challenge: null }, "invalid_request"],
    [{ code_challenge_method: "plain" }, "invalid_request"],
    [{ code_challenge_method: null }, "invalid_request"],
    [{ resource: "https://elsewhere.test/mcp" }, "invalid_target"],
  ] as [Record<string, string | null>, string][])("sends %j back as %s", (overrides, error) => {
    expect(checkAuthorize(query(overrides), RESOURCE)).toMatchObject({
      outcome: "return",
      error,
      state: "s1",
    });
  });
});

describe("callbackUrl", () => {
  it("carries the answer, the state and who is answering", () => {
    const url = new URL(callbackUrl(CLAUDE, "https://wedding.test", "a&b=c", { code: "x" }));
    expect(Object.fromEntries(url.searchParams)).toEqual({
      code: "x",
      state: "a&b=c",
      iss: "https://wedding.test",
    });
  });
});

describe("verifyPkce", () => {
  it("takes the right verifier and only that", () => {
    expect(verifyPkce(verifier, challenge)).toBe(true);
    expect(verifyPkce("w".repeat(43), challenge)).toBe(false);
    expect(verifyPkce("", challenge)).toBe(false);
    expect(verifyPkce(verifier, "")).toBe(false);
    // The "plain" method, where the two are equal.
    expect(verifyPkce(challenge, challenge)).toBe(false);
  });
});

describe("judgeRefresh", () => {
  const now = new Date("2027-01-10T00:00:00Z");
  const at = (ms: number) => new Date(now.getTime() + ms);

  it("allows a first use, and a repeat within the grace period", () => {
    expect(judgeRefresh({ usedAt: null, expiresAt: at(1) }, now)).toBe("ok");
    expect(judgeRefresh({ usedAt: at(-REFRESH_GRACE_MS), expiresAt: at(1) }, now)).toBe("ok");
  });

  it("calls a later repeat a replay, and an old one expired", () => {
    expect(judgeRefresh({ usedAt: at(-REFRESH_GRACE_MS - 1), expiresAt: at(1) }, now)).toBe("replayed");
    expect(judgeRefresh({ usedAt: null, expiresAt: now }, now)).toBe("expired");
  });
});
