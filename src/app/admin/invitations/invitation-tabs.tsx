"use client";

import { SectionTabs } from "@/components/section-tabs";

const TABS = [
  { href: "/admin/invitations", label: "Replies" },
  { href: "/admin/invitations/playlist", label: "Playlist" },
  { href: "/admin/invitations/content", label: "Wording" },
] as const;

export function InvitationTabs() {
  return <SectionTabs label="Invitation views" tabs={TABS} />;
}
