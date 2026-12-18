"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Duogram } from "@/components/duogram";
import "./wall.css";

export type WallPhoto = {
  id: number;
  caption: string | null;
  uploaderName: string | null;
};

const HOLD_MS = 7000;
const POLL_MS = 20000;
/** How long the pointer may sit still before it is hidden from the projection. */
const IDLE_MS = 2500;

/**
 * The photo wall, for a projector in the marquee.
 *
 * Two clocks. One advances the picture every few seconds; the other asks
 * the server for new uploads, so a photograph taken on the dance floor
 * is on the wall within half a minute without anyone touching the laptop.
 *
 * New photographs are inserted at the front of the list, but the index is
 * kept pointing at the same *photograph* rather than the same slot -
 * otherwise every upload would yank the wall back to something the room
 * has already seen.
 *
 * Type is sized in vw: this is read from across a marquee, and the
 * planner's 11px eyebrow and 14px hint were illegible on it.
 */
export function WallView({
  photos,
  couple,
  danceQr,
}: {
  photos: WallPhoto[];
  couple: { a: string; b: string };
  /** The dance floor's venue QR code as SVG markup, when it is open. */
  danceQr: string | null;
}) {
  const router = useRouter();
  const [currentId, setCurrentId] = useState<number | null>(photos[0]?.id ?? null);
  const idle = useIdle(IDLE_MS);

  /*
   * Derived, not stored. If the photograph on screen has just been
   * hidden it drops out of the list, findIndex returns -1, and the wall
   * falls back to the newest one on the very next render - no effect
   * chasing the state back into range, and no frame showing nothing.
   */
  const index = Math.max(
    0,
    photos.findIndex((photo) => photo.id === currentId),
  );
  const current = photos[index];

  useEffect(() => {
    if (photos.length < 2) return;
    const timer = setInterval(() => {
      setCurrentId((id) => {
        const at = photos.findIndex((photo) => photo.id === id);
        return photos[(at + 1) % photos.length].id;
      });
    }, HOLD_MS);
    return () => clearInterval(timer);
  }, [photos]);

  useEffect(() => {
    const timer = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(timer);
  }, [router]);

  if (photos.length === 0 || !current) {
    return (
      <div className="wall grid place-items-center px-[6vw] text-center" data-idle={idle ? "" : undefined}>
        <div className="flex flex-col items-center">
          <Duogram a={couple.a} b={couple.b} size="display" />
          <h1 className="mt-[3vh] font-display text-[clamp(2.5rem,6vw,6rem)] leading-tight tracking-wide">
            {couple.a} <span className="text-(--champagne)">&amp;</span> {couple.b}
          </h1>
          <p className="mt-[2vh] text-[clamp(1.25rem,2.4vw,2.5rem)] text-(--moon-soft)">
            Photographs from tonight will appear here.
          </p>
          <p className="mt-[1vh] text-[clamp(1rem,1.8vw,1.875rem)] text-(--moon-soft)">
            Add yours from the link in your invitation.
          </p>
          {danceQr && (
            <figure className="mt-[5vh] flex items-center gap-[2vw] text-left">
              <span
                aria-hidden
                className="block size-[clamp(7rem,14vw,14rem)] overflow-hidden rounded-[1vw] [&>svg]:size-full"
                // Markup from the qrcode package, built on the server from
                // our own URL: nothing a guest wrote is in it.
                dangerouslySetInnerHTML={{ __html: danceQr }}
              />
              <figcaption className="max-w-[30vw]">
                <span className="block font-display text-[clamp(1.5rem,3vw,3rem)] leading-tight text-(--champagne)">
                  Choose the next song
                </span>
                <span className="mt-[1vh] block text-[clamp(1rem,1.6vw,1.75rem)] text-(--moon-soft)">
                  Scan to ask for one and vote on what plays.
                </span>
              </figcaption>
            </figure>
          )}
        </div>
      </div>
    );
  }

  /*
   * Only the photograph on screen and its neighbours are mounted: the one
   * before, still fading out, and the one after, decoding ready to come
   * in. Mounting all of them - up to 120 full-size images - was a lot of
   * memory for a laptop that has to run all night.
   */
  const mounted = new Set([
    index,
    (index + 1) % photos.length,
    (index - 1 + photos.length) % photos.length,
  ]);

  return (
    <div className="wall relative overflow-hidden bg-black" data-idle={idle ? "" : undefined}>
      {photos.map((photo, at) =>
        mounted.has(at) ? (
          <div
            key={photo.id}
            className="absolute inset-0 transition-opacity duration-[1200ms] ease-out"
            style={{ opacity: at === index ? 1 : 0 }}
            aria-hidden={at !== index}
          >
            {/* A plain <img>: next/image cannot reach a private route. See servePhoto. */}
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={`/admin/photos/${photo.id}/image`}
              alt={photo.caption ?? "A photograph from the day"}
              decoding="async"
              fetchPriority={at === index ? "high" : "low"}
              className="absolute inset-0 size-full object-contain"
            />
          </div>
        ) : null,
      )}

      {(current.caption || current.uploaderName) && (
        <p className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/85 via-black/50 to-transparent px-[5vw] pt-[10vh] pb-[5vh] text-center text-[clamp(1.25rem,2.2vw,2.5rem)] leading-snug text-pretty">
          {current.caption}
          {current.caption && current.uploaderName && (
            <span className="text-(--moon-soft)"> - </span>
          )}
          {current.uploaderName && <span className="text-(--moon-soft)">{current.uploaderName}</span>}
        </p>
      )}
    </div>
  );
}

/** True once the pointer has sat still for `ms`; any movement clears it. */
function useIdle(ms: number): boolean {
  const [idle, setIdle] = useState(false);
  useEffect(() => {
    let timer = setTimeout(() => setIdle(true), ms);
    const wake = () => {
      setIdle(false);
      clearTimeout(timer);
      timer = setTimeout(() => setIdle(true), ms);
    };
    window.addEventListener("pointermove", wake);
    window.addEventListener("keydown", wake);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointermove", wake);
      window.removeEventListener("keydown", wake);
    };
  }, [ms]);
  return idle;
}
