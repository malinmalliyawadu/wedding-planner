import { createHash, timingSafeEqual } from "node:crypto";

/**
 * Who may ask to be connected, and what a request has to look like.
 *
 * Pure, so it can be tested without a database: this is the part of the
 * sign-in where a mistake sends a working credential to a stranger.
 *
 * **The client list is closed, and that is the design.** OAuth normally
 * lets any app register itself with any callback address, which means a
 * public endpoint that writes to the database and a consent page that has
 * to be read carefully to be safe. This server has one kind of client,
 * Claude, and Claude only ever comes back to two places: its own site, or
 * a port on the computer Claude Code is running on. So "registering" looks
 * the callback up here and hands back the matching fixed id, stores
 * nothing, and refuses everything else.
 *
 * Callback addresses: https://claude.com/docs/connectors/building/authentication
 */

/** The one permission there is. */
export const SCOPE = "planner";

export const MCP_PATH = "/api/mcp";
export const RESOURCE_METADATA_PATH = `/.well-known/oauth-protected-resource${MCP_PATH}`;

export type McpClient = {
  id: string;
  name: string;
  /** Where approving sends you, in words, for the consent page. */
  destination: string;
  allowsRedirect: (uri: string) => boolean;
};

const CLIENTS: McpClient[] = [
  {
    id: "claude",
    name: "Claude",
    destination: "claude.ai",
    allowsRedirect: (uri) => uri === "https://claude.ai/api/mcp/auth_callback",
  },
  {
    id: "claude-code",
    name: "Claude Code",
    destination: "an app on this computer",
    // Claude Code listens on whichever port is free, so any port will do.
    // The pattern is anchored at both ends: no userinfo, query or
    // fragment, and nothing after the host but a port.
    allowsRedirect: (uri) =>
      /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?\/callback$/.test(uri),
  },
];

export function findClient(id: string | null | undefined): McpClient | null {
  return CLIENTS.find((client) => client.id === id) ?? null;
}

/** The client that owns every one of these callbacks, or null. */
export function clientForRedirects(uris: string[]): McpClient | null {
  if (uris.length === 0) return null;
  return (
    CLIENTS.find((client) => uris.every((uri) => client.allowsRedirect(uri))) ??
    null
  );
}

export type AuthorizeParams = {
  client: McpClient;
  redirectUri: string;
  codeChallenge: string;
  state: string | null;
};

export type AuthorizeCheck =
  | { outcome: "ok"; params: AuthorizeParams }
  /** Unknown client or callback: say so here, and never redirect to it. */
  | { outcome: "refuse" }
  /** A known client that asked badly: send it back with the reason. */
  | {
      outcome: "return";
      redirectUri: string;
      state: string | null;
      error: string;
      description: string;
    };

export function checkAuthorize(
  query: URLSearchParams,
  resource: string,
): AuthorizeCheck {
  const client = findClient(query.get("client_id"));
  const redirectUri = query.get("redirect_uri");
  if (client === null || redirectUri === null) return { outcome: "refuse" };
  if (!client.allowsRedirect(redirectUri)) return { outcome: "refuse" };

  const state = query.get("state");
  const back = (error: string, description: string): AuthorizeCheck => ({
    outcome: "return",
    redirectUri,
    state,
    error,
    description,
  });

  if (query.get("response_type") !== "code") {
    return back("unsupported_response_type", "Only response_type=code is supported");
  }
  const codeChallenge = query.get("code_challenge") ?? "";
  if (
    query.get("code_challenge_method") !== "S256" ||
    // A SHA-256 in base64url is always 43 characters.
    !/^[A-Za-z0-9_-]{43}$/.test(codeChallenge)
  ) {
    return back("invalid_request", "PKCE with S256 is required");
  }
  if (!isOurResource(query.get("resource"), resource)) {
    return back("invalid_target", `This server only issues tokens for ${resource}`);
  }
  return { outcome: "ok", params: { client, redirectUri, codeChallenge, state } };
}

/** Older clients leave `resource` out; one that names another is refused. */
export function isOurResource(asked: string | null, resource: string): boolean {
  return asked === null || asked === resource;
}

/** The callback with an answer on it. `iss` says who answered (RFC 9207). */
export function callbackUrl(
  redirectUri: string,
  issuer: string,
  state: string | null,
  answer: Record<string, string>,
): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(answer)) {
    url.searchParams.set(key, value);
  }
  if (state !== null) url.searchParams.set("state", state);
  url.searchParams.set("iss", issuer);
  return url.toString();
}

/** Does this verifier hash to the challenge the flow was started with? */
export function verifyPkce(verifier: string, challenge: string): boolean {
  if (!/^[A-Za-z0-9\-._~]{43,128}$/.test(verifier)) return false;
  const actual = createHash("sha256").update(verifier, "ascii").digest();
  const expected = Buffer.from(challenge, "base64url");
  return expected.length === actual.length && timingSafeEqual(actual, expected);
}

/**
 * How long a used refresh token still works.
 *
 * Refresh tokens are single use, so a second use normally means a copy
 * has leaked. But a dropped connection, or two chats refreshing at the
 * same moment, looks exactly the same for the first few seconds.
 */
export const REFRESH_GRACE_MS = 60_000;

export function judgeRefresh(
  token: { usedAt: Date | null; expiresAt: Date },
  now: Date,
): "ok" | "expired" | "replayed" {
  if (
    token.usedAt !== null &&
    now.getTime() - token.usedAt.getTime() > REFRESH_GRACE_MS
  ) {
    return "replayed";
  }
  return token.expiresAt.getTime() <= now.getTime() ? "expired" : "ok";
}
