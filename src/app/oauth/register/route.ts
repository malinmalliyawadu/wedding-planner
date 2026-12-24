import { z } from "zod";
import { oauthError, oauthJson, readSmallBody } from "@/lib/mcp/http";
import { SCOPE, clientForRedirects } from "@/lib/mcp/oauth-rules";

/**
 * Client registration (RFC 7591), which here is a lookup: it writes
 * nothing, and every copy of Claude gets the same id. See `oauth-rules.ts`.
 */
export const dynamic = "force-dynamic";

const body = z.object({ redirect_uris: z.array(z.string()).min(1).max(10) });

export async function POST(request: Request) {
  const text = await readSmallBody(request);
  if (text === null) return oauthError(413, "invalid_client_metadata", "Too large");

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return oauthError(400, "invalid_client_metadata", "Expected JSON");
  }
  const parsed = body.safeParse(json);
  if (!parsed.success) {
    return oauthError(400, "invalid_redirect_uri", "redirect_uris is required");
  }
  const client = clientForRedirects(parsed.data.redirect_uris);
  if (client === null) {
    return oauthError(400, "invalid_redirect_uri", "Only Claude can connect to this server");
  }
  return oauthJson(201, {
    client_id: client.id,
    client_name: client.name,
    redirect_uris: parsed.data.redirect_uris,
    grant_types: ["authorization_code", "refresh_token"],
    response_types: ["code"],
    token_endpoint_auth_method: "none",
    scope: SCOPE,
  });
}
