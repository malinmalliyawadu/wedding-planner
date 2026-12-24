import { oauthError, oauthJson, readSmallBody } from "@/lib/mcp/http";
import { redeemCode, refresh, type TokenPair } from "@/lib/mcp/oauth";
import { MCP_PATH, SCOPE, isOurResource } from "@/lib/mcp/oauth-rules";
import { requestOrigin } from "@/lib/request-origin";

/**
 * A code or a refresh token in, a new pair out.
 *
 * Every failure to match says the same `invalid_grant`, which is also the
 * exact word Claude needs to hear to ask you to connect again.
 */
export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const text = await readSmallBody(request);
  if (text === null) return oauthError(413, "invalid_request", "Too large");
  const form = new URLSearchParams(text);

  const resource = `${await requestOrigin()}${MCP_PATH}`;
  if (!isOurResource(form.get("resource"), resource)) {
    return oauthError(400, "invalid_target", `Tokens here are only for ${resource}`);
  }

  const clientId = form.get("client_id");
  if (!clientId) return oauthError(400, "invalid_request", "client_id is required");

  let pair: TokenPair | null;
  switch (form.get("grant_type")) {
    case "authorization_code": {
      const code = form.get("code");
      const redirectUri = form.get("redirect_uri");
      const verifier = form.get("code_verifier");
      if (!code || !redirectUri || !verifier) {
        return oauthError(
          400,
          "invalid_request",
          "code, redirect_uri and code_verifier are required",
        );
      }
      pair = await redeemCode({ code, clientId, redirectUri, verifier });
      break;
    }
    case "refresh_token": {
      const token = form.get("refresh_token");
      if (!token) return oauthError(400, "invalid_request", "refresh_token is required");
      pair = await refresh(token, clientId);
      break;
    }
    default:
      return oauthError(
        400,
        "unsupported_grant_type",
        "Use authorization_code or refresh_token",
      );
  }

  if (pair === null) {
    return oauthError(400, "invalid_grant", "Expired, already used or revoked");
  }
  return oauthJson(200, {
    access_token: pair.accessToken,
    token_type: "Bearer",
    expires_in: pair.expiresInSeconds,
    refresh_token: pair.refreshToken,
    scope: SCOPE,
  });
}
