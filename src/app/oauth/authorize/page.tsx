import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Button } from "@/components/ui";
import { requireAdmin } from "@/lib/auth/session";
import { MCP_PATH, callbackUrl, checkAuthorize } from "@/lib/mcp/oauth-rules";
import { requestOrigin } from "@/lib/request-origin";
import { answerConnection } from "./actions";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "Connect Claude - The Wedding Ledger",
  robots: { index: false, follow: false },
};

/**
 * "Claude would like to read the planner." The proxy has already asked
 * for a passkey by the time this renders, so the question here is only
 * whether you meant it.
 */
export default async function AuthorizePage({
  searchParams,
}: PageProps<"/oauth/authorize">) {
  await requireAdmin();

  const query = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) {
    // A repeated parameter is not something Claude sends; first one wins.
    const first = Array.isArray(value) ? value[0] : value;
    if (first !== undefined) query.set(key, first);
  }
  const origin = await requestOrigin();
  const check = checkAuthorize(query, `${origin}${MCP_PATH}`);

  if (check.outcome === "return") {
    redirect(
      callbackUrl(check.redirectUri, origin, check.state, {
        error: check.error,
        error_description: check.description,
      }),
    );
  }

  return (
    <main className="grain relative flex min-h-dvh items-center justify-center bg-paper px-4 py-12">
      <div className="w-full max-w-sm">
        <div className="mb-7 text-center">
          <p className="eyebrow text-brass">The Wedding Ledger</p>
          <h1 className="mt-2 font-display text-3xl leading-tight">
            {check.outcome === "ok"
              ? `Connect ${check.params.client.name}?`
              : "Not a request from Claude"}
          </h1>
          <div className="mx-auto mt-4 max-w-24 rule-double pb-1" />
        </div>

        <div className="rounded-lg border border-hairline bg-card p-6 text-sm text-ink-soft shadow-card">
          {check.outcome === "ok" ? (
            <>
              <p>It will be able to:</p>
              <ul className="mt-2 list-disc space-y-1 pl-5">
                <li>
                  read the whole planner: guests, addresses, replies, budget,
                  savings, seating and the run sheet
                </li>
                <li>add to it and change what is there</li>
              </ul>
              <p className="mt-3">
                It cannot delete anything, publish the invitation or change how
                you sign in.
              </p>
              <p className="mt-3">
                Approving sends you to{" "}
                <strong className="font-semibold text-ink">
                  {check.params.client.destination}
                </strong>
                . Only go on if you started this from Claude yourself just now.
              </p>
              <form action={answerConnection} className="mt-5 flex gap-2">
                <input type="hidden" name="request" value={query.toString()} />
                <Button type="submit" name="answer" value="connect">
                  Connect
                </Button>
                <Button type="submit" name="answer" value="cancel" variant="subtle">
                  Cancel
                </Button>
              </form>
            </>
          ) : (
            <p>
              This link asks to connect something other than Claude, or it was
              cut short. Nothing has been shared. Start again from
              Claude&rsquo;s connector settings.
            </p>
          )}
        </div>
      </div>
    </main>
  );
}
