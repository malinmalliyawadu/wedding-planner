"use client";

import { useEffect, useState } from "react";

/**
 * A reply button that follows the guest down the page on a phone.
 *
 * It appears once the invitation's opening card has scrolled away and
 * hides again while the reply card is actually on screen, so it never
 * covers the thing it is pointing at. From `sm` up the ribbon carries
 * the reply itself, so this is for phones only - two reply buttons on
 * one screen is one too many.
 *
 * Once the household has replied it is not shown at all: "reply to your
 * invitation" is then a request they have already met, and the ribbon
 * still leads back to the card if they want to change it.
 */
export function StickyRsvp({ replied }: { replied: boolean }) {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (replied) return;
    const rsvp = document.getElementById("rsvp");
    const hero = document.getElementById("invitation-title");
    if (!rsvp || !hero) return;

    let heroGone = false;
    let rsvpShowing = false;
    const sync = () => setVisible(heroGone && !rsvpShowing);

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.target === hero) heroGone = !entry.isIntersecting;
          if (entry.target === rsvp) rsvpShowing = entry.isIntersecting;
        }
        sync();
      },
      // A sliver counts as "showing": by the time the reply card's top
      // edge is up, the guest has found it and the bar is just clutter.
      { rootMargin: "-20% 0px -20% 0px" },
    );
    observer.observe(hero);
    observer.observe(rsvp);
    return () => observer.disconnect();
  }, [replied]);

  if (replied) return null;

  return (
    <div
      className={`fixed inset-x-0 bottom-0 z-40 flex justify-center px-4 pb-[max(1rem,env(safe-area-inset-bottom))] transition-opacity duration-200 sm:hidden ${
        visible ? "opacity-100" : "pointer-events-none opacity-0"
      }`}
    >
      <a
        href="#rsvp"
        tabIndex={visible ? undefined : -1}
        aria-hidden={!visible}
        className="inline-flex min-h-12 w-full max-w-sm items-center justify-center rounded-full bg-ink px-6 text-[0.8125rem] font-semibold tracking-caps text-paper uppercase shadow-overlay"
      >
        Reply to your invitation
      </a>
    </div>
  );
}
