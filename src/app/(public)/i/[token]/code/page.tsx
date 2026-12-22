import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import QRCode from "qrcode";
import { isBoothConfigured } from "@/lib/booth";
import { inviteUrl } from "@/lib/invite-token";
import { getInvitation, getSiteContent } from "@/lib/public/queries";
import { requestOrigin } from "@/lib/request-origin";
import { Ornament, Rise } from "../../../sections";

/**
 * The household's own QR code, to hold up to the photo booth: the same
 * link as on their invitation, for the guest who has it on their phone
 * and not in their pocket. The booth reads it, and the photographs go
 * into the album under their name.
 *
 * Drawn as big as the phone allows, in black on white with nothing
 * beside it, and at the lowest error correction: a screen has no
 * creases to correct for, and fewer, larger squares are what a camera
 * can read from arm's length in a dim room.
 *
 * It shows a guest nothing they do not already hold - it is the address
 * of the page they came from.
 */
export const dynamic = "force-dynamic";

export const metadata: Metadata = { title: "Your code for the photo booth" };

export default async function BoothCodePage({ params }: PageProps<"/i/[token]/code">) {
  const { token } = await params;
  const [invitation, site] = await Promise.all([getInvitation(token), getSiteContent()]);
  if (!invitation || !site?.photosEnabled || !isBoothConfigured()) notFound();

  const svg = await QRCode.toString(inviteUrl(await requestOrigin(), token), {
    type: "svg",
    margin: 3,
    errorCorrectionLevel: "L",
    color: { dark: "#000000ff", light: "#ffffffff" },
  });

  return (
    <main
      id="main"
      className="relative mx-auto flex min-h-dvh w-full max-w-md flex-col items-center justify-center px-5 py-10 text-center"
    >
      <Rise as="header">
        <p className="eyebrow text-brass">For the photo booth</p>
        <h1 className="mt-3 font-display text-[clamp(1.85rem,6.5vw,2.75rem)] leading-tight text-balance text-ink">
          {invitation.householdName}
        </h1>
        <Ornament motif="camera" className="mt-5" />
      </Rise>
      <Rise className="mt-8 w-full">
        <div
          role="img"
          aria-label="Your QR code for the photo booth"
          className="bg-white shadow-card [&>svg]:block [&>svg]:h-auto [&>svg]:w-full"
          // Markup from the qrcode package, built here from our own link.
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      </Rise>
      <Rise className="mt-8 flex flex-col items-center gap-6">
        <p className="formula max-w-sm text-[1.15rem] leading-relaxed text-balance text-ink-soft">
          Hold this up to the booth before you start, and your photographs
          go into the album under your name.
        </p>
        <Link
          href={`/i/${token}/photos`}
          className="inline-flex min-h-12 items-center justify-center rounded-full border border-hairline-strong px-8 text-[0.8125rem] font-semibold tracking-caps text-ink uppercase transition-colors hover:border-ink-faint hover:bg-card"
        >
          Back to the album
        </Link>
      </Rise>
    </main>
  );
}
