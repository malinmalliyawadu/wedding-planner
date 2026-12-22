import { isBoothConfigured, verifyBoothToken } from "./booth";

/**
 * What the photo booth's two routes share: who may knock, and how they
 * are answered. The only reader is a program, so everything is JSON.
 */
export function boothJson(status: number, body: unknown, headers: Record<string, string> = {}) {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", ...headers },
  });
}

/** The 401 or 503 that stops a request before it is read, or null to go on. */
export function refuseBooth(request: Request): Response | null {
  if (!isBoothConfigured()) {
    return boothJson(503, { error: "The photo booth is not set up on this site: BOOTH_SYNC_TOKEN is unset" });
  }
  if (!verifyBoothToken(request.headers.get("authorization"))) {
    return boothJson(401, { error: "That is not the booth's token" }, { "WWW-Authenticate": 'Bearer realm="photo booth"' });
  }
  return null;
}
