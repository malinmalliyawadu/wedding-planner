import { oauthJson } from "@/lib/mcp/http";
import { MCP_PATH, SCOPE } from "@/lib/mcp/oauth-rules";
import { requestOrigin } from "@/lib/request-origin";

/** Where Claude learns who hands out tokens for `/api/mcp` (RFC 9728). */
export const dynamic = "force-dynamic";

export async function GET() {
  const origin = await requestOrigin();
  return oauthJson(200, {
    resource: `${origin}${MCP_PATH}`,
    authorization_servers: [origin],
    scopes_supported: [SCOPE],
    bearer_methods_supported: ["header"],
  });
}
