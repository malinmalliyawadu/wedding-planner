import { z } from "zod";
import { boothJson, refuseBooth } from "@/lib/booth-door";
import { inviteTokenFromLink } from "@/lib/invite-token";
import { getHouseholdForToken } from "@/lib/public/queries";

/**
 * Whose invitation is this? The photo booth asks when a guest holds
 * their QR code up to its camera, so the kiosk can greet them by name
 * before the photographs are taken. The photographs then arrive at
 * `/api/booth/photos` with the same link, which is what files them.
 *
 * The answer is a household's name and nothing else, and only for
 * somebody already holding its link. The link comes in the body rather
 * than the address because it is a credential, and addresses get logged.
 * The venue's dance floor code is the same picture for everybody, so it
 * names nobody and is a 404 like any other link.
 */
export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const body = z.object({ code: z.string().max(2000) });

export async function POST(request: Request) {
  const refusal = refuseBooth(request);
  if (refusal) return refusal;

  const parsed = body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return boothJson(400, { error: "Expected {\"code\": \"...\"}" });

  const token = inviteTokenFromLink(parsed.data.code);
  const household = token === null ? null : await getHouseholdForToken(token);
  if (!household) return boothJson(404, { error: "That code is nobody's invitation" });
  return boothJson(200, { name: household.name });
}
