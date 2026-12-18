import type { Metadata } from "next";
import Link from "next/link";
import { Notice, noticeLinkClass } from "./notice";

/**
 * A guest's bad link: a mistyped invitation, a booth print that has not
 * arrived or has been hidden, a retired QR code, or the whole site
 * switched off. The note covers all of those without saying which - "not
 * published" is not something to tell a stranger - and points at the
 * front door, which is where a guest who has lost their link is helped.
 */
export const metadata: Metadata = { title: "Not here" };

export default function PublicNotFound() {
  return (
    <Notice
      title="Nothing here"
      action={
        <Link href="/" className={noticeLinkClass}>
          Go to the front door
        </Link>
      }
    >
      <p>
        This link does not lead anywhere just now. It may not be ready yet, or it may have been
        taken down. If one of us sent it to you, ask and we will send it again.
      </p>
    </Notice>
  );
}
