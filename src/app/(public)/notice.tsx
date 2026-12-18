import type { ReactNode } from "react";
import { FloralCorner, Frame, FrameCorners, Ornament } from "./sections";

/**
 * A short note on the invitation's own stationery: what a guest sees when
 * a link does not lead anywhere, or a page fails to load. The planner's
 * plain ivory 404 is the wrong register for somebody who arrived from a
 * card, and its advice ("check the link was copied in full") is wrong for
 * a QR code. So it is the front door's calling card, cut down to a line
 * or two, and it says nothing a stranger should not hear.
 */
export function Notice({
  title,
  children,
  action,
}: {
  title: string;
  children: ReactNode;
  action?: ReactNode;
}) {
  return (
    <main
      id="main"
      className="relative isolate flex min-h-dvh w-full flex-col items-center justify-center overflow-hidden px-5 py-16 text-center sm:px-6"
    >
      <div className="wash absolute inset-0 -z-10" aria-hidden />
      <FloralCorner at="top-left" className="w-[40%] max-w-[16rem]" />
      <div className="card-in-hand relative isolate mx-auto w-full max-w-md px-6 py-12 sm:px-10">
        <Frame />
        <FrameCorners />
        <h1 className="engraved text-[clamp(1.9rem,8vw,2.75rem)] leading-tight text-balance text-ink">{title}</h1>
        <Ornament className="mt-6" />
        <div className="formula mt-6 text-[1.2rem] leading-relaxed text-pretty text-ink-soft">{children}</div>
        {action && <div className="mt-8">{action}</div>}
      </div>
    </main>
  );
}

/** The quiet way out of a notice, to the front door. */
export const noticeLinkClass =
  "inline-flex min-h-11 items-center px-3 text-sm text-ink-soft underline decoration-hairline-strong underline-offset-4 transition-colors hover:text-ink";
