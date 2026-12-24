import { oauthJson } from "@/lib/mcp/http";
import { SCOPE } from "@/lib/mcp/oauth-rules";
import { requestOrigin } from "@/lib/request-origin";

/** Where Claude learns how to ask for a token (RFC 8414). */
export const dynamic = "force-dynamic";

export async function GET() {
  const origin = await requestOrigin();
  return oauthJson(200, {
    issuer: origin,
    authorization_endpoint: `${origin}/oauth/authorize`,
    token_endpoint: `${origin}/oauth/token`,
    registration_endpoint: `${origin}/oauth/register`,
    response_types_supported: ["code"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    code_challenge_methods_supported: ["S256"],
    token_endpoint_auth_methods_supported: ["none"],
    authorization_response_iss_parameter_supported: true,
    scopes_supported: [SCOPE],
  });
}
