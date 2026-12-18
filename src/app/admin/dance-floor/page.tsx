import { inArray } from "drizzle-orm";
import { MonitorPlay } from "lucide-react";
import Link from "next/link";
import QRCode from "qrcode";
import { db } from "@/db";
import { households } from "@/db/schema";
import { Chip, EmptyState, HowItWorks, PageHeader } from "@/components/ui";
import {
  bridgeHealth,
  danceShareUrl,
  getFloor,
  isBridgeConfigured,
  lastEffectPress,
  loadQueue,
  recentHistory,
  replyCardFallback,
  type QueueRow,
} from "@/lib/dj-floor";
import { parseAutoExcluded, parseBackdropChoice } from "@/lib/dj-backdrops";
import { effectLabel, pressState } from "@/lib/dj-effects";
import { canSkip, leaving, tally, upcoming } from "@/lib/dj-queue";
import { requestOrigin } from "@/lib/request-origin";
import { describeSong } from "@/lib/songs";
import {
  AccessSwitch,
  ActButton,
  AddSongForm,
  AutoRefresh,
  BackdropPicker,
  EffectsPanel,
  ScreenMovement,
  ScreenTiming,
  ShareCodeCard,
  ThresholdForm,
} from "./controls";

export const dynamic = "force-dynamic";

/**
 * The dance floor from behind the decks.
 *
 * The guests' page shows the queue without names; this one says who asked
 * for what, which songs djay could not find, and whether the laptop
 * running the bridge is still checking in. Everything a guest can do, the
 * couple can overrule from here: skip, remove, mark what is on air.
 */
export default async function DanceFloorAdminPage() {
  const [floor, { items, votes }, history, lastPress] = await Promise.all([
    getFloor(),
    loadQueue(),
    recentHistory(),
    lastEffectPress(),
  ]);

  const householdIds = [
    ...new Set(
      [...items, ...history]
        .map((item) => item.householdId)
        .filter((id): id is number => id !== null),
    ),
  ];
  const names = new Map(
    householdIds.length === 0
      ? []
      : (
          await db
            .select({ id: households.id, name: households.name })
            .from(households)
            .where(inArray(households.id, householdIds))
        ).map((h) => [h.id, h.name]),
  );
  const who = (item: QueueRow) =>
    item.householdId !== null
      ? (names.get(item.householdId) ?? "A household")
      : item.phoneKey !== null
        ? "A phone, from the QR code"
        : item.fromReplyCards
          ? "The reply cards"
          : "You / the DJ";

  const shareUrl = floor.shareCode ? danceShareUrl(await requestOrigin(), floor.shareCode) : null;
  const shareSvg = shareUrl
    ? await QRCode.toString(shareUrl, {
        type: "svg",
        margin: 1,
        // Medium correction: a printed card gets a drink set down on it.
        errorCorrectionLevel: "M",
        color: { dark: "#212b25ff", light: "#ffffffff" },
      })
    : null;

  const skipVotes = tally(votes, "skip");
  const playing = items.find((item) => item.status === "playing") ?? null;
  // In the order djay was given them, which is the order it plays them.
  const cued = items
    .filter((item) => item.status === "cued")
    .sort((a, b) => (a.cuedAt?.getTime() ?? 0) - (b.cuedAt?.getTime() ?? 0) || a.id - b.id);
  const waiting = upcoming(items, votes);
  const skipOpen = canSkip(items);
  // Voted off: off the list when the next song starts.
  const going = new Set(leaving(items, votes, floor.skipVotesNeeded));

  const bridge = bridgeHealth(floor);
  const now = new Date();
  // What keeps djay going when nobody is asking: once these run out too,
  // djay's Queue empties and the music stops after the song on air.
  const fallbackLeft = waiting.length === 0 && (await replyCardFallback(now)) !== null;

  return (
    <>
      <AutoRefresh />
      <PageHeader
        eyebrow="On the night"
        title="Dance floor"
        actions={
          <Link
            href="/wall/screen"
            className="inline-flex min-h-9 items-center gap-2 rounded-md border border-hairline-strong bg-card px-4 text-sm text-ink transition-colors hover:border-ink-faint pointer-coarse:min-h-11"
          >
            <MonitorPlay className="size-4" aria-hidden />
            Open the lyrics screen
          </Link>
        }
      >
        <p className="mt-3 max-w-[70ch] text-sm text-ink-soft">
          Guests ask for songs and vote on them; the DJ laptop plays the list
          in the order the room wants.
        </p>
        <HowItWorks>
          <p>
            Requests and votes come from invitation links, or from the QR
            code at the venue. The list plays in order of up votes less down
            votes.
          </p>
          <p>
            The bridge on the DJ laptop keeps the next two requests in djay
            Pro&rsquo;s queue, and presses Skip when enough guests vote the
            playing song off. The
            same number of down votes takes a waiting song off the list, if
            they outnumber its up votes.
          </p>
          <p>A song djay cannot find is dropped, and whoever wanted it can ask again.</p>
          <p>
            The lyrics screen is for the projector: the song on air, its
            words in time with it where they can be found, and a backdrop
            moving to the music - one you choose below, or a new one each
            song. Open it on whatever drives the projector,
            not the DJ laptop, which djay needs to itself. The bridge sends
            it the decks through this site, so the bridge has to be running.
          </p>
        </HowItWorks>
      </PageHeader>

      <div className="space-y-8">
        <AccessSwitch access={floor.access} />

        <section className="rounded-lg border border-hairline bg-card p-5">
          <ShareCodeCard url={shareUrl} svg={shareSvg} />
        </section>

        <section className="grid grid-cols-1 gap-4 lg:grid-cols-2">
          <div className="rounded-lg border border-hairline bg-card p-5">
            <p className="eyebrow text-ink-faint">The bridge</p>
            {!isBridgeConfigured() ? (
              <p className="mt-2 text-sm text-madder">
                The laptop has no key to connect with yet. Setting one up is in
                DEPLOYMENT.md, under the dance floor.
              </p>
            ) : (
              <p className="mt-2 text-sm text-ink-soft">
                <span className={bridge.live ? "text-fern" : "text-madder"}>
                  {bridge.live ? "Connected" : bridge.agoMs === null ? "Never connected" : "Not heard from"}
                </span>
                {bridge.agoMs !== null && (
                  <>
                    {" · last checked in "}
                    <span className="figures">{formatAgo(bridge.agoMs)}</span> ago
                  </>
                )}
              </p>
            )}
          </div>
          <div className="rounded-lg border border-hairline bg-card p-5">
            <ThresholdForm value={floor.skipVotesNeeded} />
          </div>
        </section>

        <section>
          <h2 className="eyebrow mb-2 text-brass">Lyrics screen backdrop</h2>
          <BackdropPicker
            backdrop={parseBackdropChoice(floor.screenBackdrop)}
            autoExcluded={parseAutoExcluded(floor.screenAutoExcluded)}
          />
        </section>

        <section>
          <h2 className="eyebrow mb-2 text-brass">Lyrics screen movement</h2>
          <ScreenMovement beatPercent={floor.screenBeatPercent} dropPercent={floor.screenDropPercent} />
        </section>

        <section>
          <h2 className="eyebrow mb-2 text-brass">Lyrics screen timing</h2>
          <ScreenTiming delayMs={floor.screenDelayMs} beatTest={floor.screenBeatTest} />
        </section>

        <section>
          <h2 className="eyebrow mb-2 text-brass">On air</h2>
          {playing ? (
            <div className="flex flex-col gap-3 rounded-lg border border-hairline bg-card p-5 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex min-w-0 items-center gap-4">
                <Cover url={playing.coverUrl} className="size-16" />
                <div className="min-w-0">
                  <p className="font-display text-xl text-ink">{describeSong(playing)}</p>
                  <p className="mt-1 text-sm text-ink-soft">
                    {who(playing)} ·{" "}
                    <span className="figures">{skipVotes.get(playing.id) ?? 0}</span> of{" "}
                    <span className="figures">{floor.skipVotesNeeded}</span> votes to skip
                    {playing.skipRequested && (
                      <span className="text-madder">
                        {skipOpen ? " · skipping" : " · skipping once djay has the next song"}
                      </span>
                    )}
                  </p>
                  {!skipOpen && !playing.skipRequested && (
                    <p className="mt-1 text-xs text-ink-faint">
                      Skipping opens once djay has the next song lined up.
                    </p>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-2">
                <ActButton kind="skip" itemId={playing.id} variant="danger" disabled={!skipOpen}>
                  Skip it
                </ActButton>
                <ActButton kind="nothingOn">Nothing is on</ActButton>
              </div>
            </div>
          ) : (
            <p className="text-sm text-ink-faint">
              Nothing the bridge recognises. If it cannot read djay&rsquo;s
              decks, mark a song as on air from the list below.
            </p>
          )}
        </section>

        {isBridgeConfigured() && (
          <section>
            <h2 className="eyebrow mb-2 text-brass">Effects</h2>
            <div className="rounded-lg border border-hairline bg-card p-5">
              {floor.bridgeEffects.length === 0 ? (
                <p className="text-sm text-ink-faint">
                  The laptop has not reported any effects. Teach djay one
                  and name it in the bridge&rsquo;s <code>fx.config.json</code>{" "}
                  (the bridge README, &ldquo;Effects over MIDI&rdquo;), then
                  restart the bridge.
                </p>
              ) : (
                <>
                  <EffectsPanel
                    effects={floor.bridgeEffects.map((name) => ({ name, label: effectLabel(name) }))}
                    live={bridge.live}
                  />
                  <p className="mt-3 text-sm text-ink-soft">
                    {!bridge.live ? (
                      <span className="text-madder">
                        The laptop is not checking in, so an effect would be lost.
                      </span>
                    ) : lastPress ? (
                      <>
                        {effectLabel(lastPress.name)}
                        {" · "}
                        {
                          {
                            sent: "sent to the laptop",
                            waiting: "waiting for the laptop",
                            missed: <span className="text-madder">the laptop did not collect it in time</span>,
                          }[pressState(lastPress, now)]
                        }{" "}
                        <span className="figures">
                          {formatAgo(now.getTime() - lastPress.requestedAt.getTime())}
                        </span>{" "}
                        ago
                      </>
                    ) : (
                      "Played in djay a few seconds after you press, when the laptop next checks in."
                    )}
                  </p>
                </>
              )}
            </div>
          </section>
        )}

        <section>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h2 className="eyebrow text-brass">Up next</h2>
            <ActButton
              kind="importReplies"
              variant="ghost"
              confirmText="Adds every song from the reply cards to the queue, with a vote from each household that asked for it."
              confirmLabel="Add them"
            >
              Add the reply cards&rsquo; songs
            </ActButton>
          </div>
          {cued.length === 0 && waiting.length === 0 ? (
            <EmptyState
              title="Nothing waiting"
              hint="Songs guests ask for appear here, most voted first."
            />
          ) : (
            <div className="overflow-x-auto rounded-lg border border-hairline bg-card">
              <table className="w-full min-w-[36rem] text-sm">
                <thead>
                  <tr className="border-b border-hairline text-left text-xs text-ink-faint">
                    <th className="px-4 py-2 font-medium">Song</th>
                    <th className="px-4 py-2 font-medium">Asked by</th>
                    <th className="px-4 py-2 text-right font-medium">Up</th>
                    <th className="px-4 py-2 text-right font-medium">Down</th>
                    <th className="px-4 py-2" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-hairline">
                  {cued.map((item, index) => (
                    <tr key={item.id} className="group">
                      <td className="px-4 py-2.5 text-ink">
                        <div className="flex items-center gap-3">
                          <Cover url={item.coverUrl} className="size-8" />
                          <span>
                            {describeSong(item)}{" "}
                            <Chip tone="fern">{index === 0 ? "next in djay" : "then, in djay"}</Chip>
                            {item.skipRequested && <Chip tone="madder">will skip</Chip>}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-ink-soft">{who(item)}</td>
                      <td className="px-4 py-2.5 text-right text-ink-faint">-</td>
                      <td className="px-4 py-2.5 text-right text-ink-faint">-</td>
                      <td className="px-4 py-2.5">
                        <div className="row-actions flex justify-end gap-2">
                          <ActButton kind="onAir" itemId={item.id} variant="ghost">
                            Mark as playing
                          </ActButton>
                          {!item.skipRequested && (
                            <ActButton kind="skip" itemId={item.id} variant="danger">
                              Skip when on
                            </ActButton>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                  {waiting.map((item) => (
                    <tr key={item.id} className="group">
                      <td className="px-4 py-2.5 text-ink">
                        <div className="flex items-center gap-3">
                          <Cover url={item.coverUrl} className="size-8" />
                          <span>
                            {describeSong(item)}
                            {going.has(item.id) && (
                              <>
                                {" "}
                                <Chip tone="madder">off at the next song</Chip>
                              </>
                            )}
                          </span>
                        </div>
                      </td>
                      <td className="px-4 py-2.5 text-ink-soft">{who(item)}</td>
                      <td className="figures px-4 py-2.5 text-right">{item.upVotes}</td>
                      <td
                        className={`figures px-4 py-2.5 text-right ${item.downVotes > 0 ? "text-madder" : "text-ink-faint"}`}
                      >
                        {item.downVotes}
                      </td>
                      <td className="px-4 py-2.5">
                        <div className="row-actions flex justify-end gap-2">
                          <ActButton kind="onAir" itemId={item.id} variant="ghost">
                            Mark as playing
                          </ActButton>
                          <ActButton kind="skip" itemId={item.id} variant="danger">
                            Remove
                          </ActButton>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {waiting.length === 0 && (
            // djay plays from its own Queue, and turns Automix off when that
            // runs out: the song on air finishes and then there is silence.
            <p className={`mt-2 max-w-[70ch] text-sm ${fallbackLeft ? "text-ink-faint" : "text-madder"}`}>
              {fallbackLeft
                ? "When nobody is asking, djay is given the reply cards’ songs one at a time, most asked for first."
                : "Every song from the reply cards has been on tonight. When djay runs out of songs it stops after the one on air, so add some yourselves."}
            </p>
          )}
        </section>

        <section className="rounded-lg border border-hairline bg-card p-5">
          <h2 className="eyebrow mb-3 text-ink-faint">Add a song yourselves</h2>
          <AddSongForm />
        </section>

        {history.length > 0 && (
          <section>
            <h2 className="eyebrow mb-2 text-ink-faint">Earlier</h2>
            <ul className="divide-y divide-hairline text-sm">
              {history.map((item) => (
                <li key={item.id} className="flex flex-wrap items-baseline justify-between gap-2 py-2">
                  <span className="text-ink-soft">{describeSong(item)}</span>
                  <span className="text-xs text-ink-faint">
                    {historyLabel(item)} · {who(item)}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  );
}

const HISTORY_LABEL: Partial<Record<QueueRow["status"], string>> = {
  played: "played",
  skipped: "skipped",
  removed: "removed",
  unavailable: "not found",
};

/**
 * A skipped song that never started was voted off the list before it
 * played - nothing else ends a request as skipped without its going on
 * air (`transition`).
 */
function historyLabel(item: QueueRow): string {
  if (item.status === "skipped" && item.startedAt === null) return "voted off the list";
  return HISTORY_LABEL[item.status] ?? item.status;
}

/**
 * "12s", "4m", "2h": set in the figure face by the caller, with "ago"
 * outside it - a mono space is a full character wide and reads as two.
 */
function formatAgo(ms: number): string {
  const seconds = Math.max(0, Math.round(ms / 1000));
  if (seconds < 60) return `${seconds}s`;
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes}m`;
  return `${Math.round(minutes / 60)}h`;
}

/**
 * The album cover the server found for a song, or an empty square so the
 * titles still line up. A plain `<img>`: see servePhoto on why not
 * `next/image`.
 */
function Cover({ url, className }: { url: string | null; className: string }) {
  if (!url) return <span aria-hidden className={`shrink-0 rounded-sm bg-paper ${className}`} />;
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url}
      alt=""
      width={250}
      height={250}
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      className={`shrink-0 rounded-sm bg-paper object-cover ${className}`}
    />
  );
}
