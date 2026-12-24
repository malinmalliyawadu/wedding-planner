"use server";

import { redirect } from "next/navigation";
import { requireAdmin } from "@/lib/auth/session";
import { issueCode } from "@/lib/mcp/oauth";
import { MCP_PATH, callbackUrl, checkAuthorize } from "@/lib/mcp/oauth-rules";
import { requestOrigin } from "@/lib/request-origin";

/**
 * The answer to the consent page. The request is checked again from
 * scratch, because the page's hidden field is only what a browser says
 * the page was showing.
 */
export async function answerConnection(formData: FormData): Promise<void> {
  await requireAdmin();

  const origin = await requestOrigin();
  const request = formData.get("request");
  const check = checkAuthorize(
    new URLSearchParams(typeof request === "string" ? request : ""),
    `${origin}${MCP_PATH}`,
  );
  if (check.outcome !== "ok") redirect("/admin/access");

  const { client, redirectUri, codeChallenge, state } = check.params;
  const answer: Record<string, string> =
    formData.get("answer") === "connect"
      ? { code: await issueCode({ clientId: client.id, redirectUri, codeChallenge }) }
      : { error: "access_denied" };
  redirect(callbackUrl(redirectUri, origin, state, answer));
}
