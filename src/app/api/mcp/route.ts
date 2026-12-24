import { createMcpHandler } from "@modelcontextprotocol/server";
import { oauthError } from "@/lib/mcp/http";
import { findAccess } from "@/lib/mcp/oauth";
import { RESOURCE_METADATA_PATH, SCOPE } from "@/lib/mcp/oauth-rules";
import { buildServer } from "@/lib/mcp/server";
import { requestOrigin } from "@/lib/request-origin";

/**
 * The planner, for Claude (M12). Every request carries a token from
 * `/oauth/token` and is checked here before a byte of the body is read:
 * the proxy lets this one path past, so this is the only lock on it.
 *
 * Nothing is kept between requests - no session, no stream held open -
 * so a redeploy in the middle of a conversation goes unnoticed.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const handler = createMcpHandler(buildServer, {
  maxRequestBodySize: 256 * 1024,
  onerror: (error) => console.error("[mcp]", error.message),
});

async function serve(request: Request): Promise<Response> {
  const authorization = request.headers.get("authorization");
  const access = await findAccess(authorization);
  if (access === null) {
    // This header is how Claude finds the sign-in, and a stale token has
    // to be named as one or it will not try refreshing.
    const metadata = `${await requestOrigin()}${RESOURCE_METADATA_PATH}`;
    const response = oauthError(401, "invalid_token", "Connect to the planner first");
    response.headers.set(
      "WWW-Authenticate",
      `Bearer ${authorization === null ? "" : 'error="invalid_token", '}resource_metadata="${metadata}", scope="${SCOPE}"`,
    );
    return response;
  }
  return handler.fetch(request, {
    authInfo: {
      token: "", // Already checked; nothing past here needs to hold it.
      clientId: access.clientId,
      scopes: [SCOPE],
      expiresAt: Math.floor(access.expiresAt.getTime() / 1000),
    },
  });
}

export { serve as GET, serve as POST, serve as DELETE };
