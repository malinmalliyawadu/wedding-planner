import { desc, isNotNull } from "drizzle-orm";
import Link from "next/link";
import { MonitorPlay } from "lucide-react";
import { db } from "@/db";
import { photos } from "@/db/schema";
import { EmptyState, PageHeader } from "@/components/ui";
import { toGalleryItem } from "@/lib/gallery";
import { isStorageConfigured } from "@/lib/storage";
import { PlannerGallery } from "./planner-gallery";

export const dynamic = "force-dynamic";

export default async function PhotosPage() {
  const rows = await db
    .select({
      id: photos.id,
      caption: photos.caption,
      uploaderName: photos.uploaderName,
      width: photos.width,
      height: photos.height,
      fromBooth: isNotNull(photos.boothSessionId).mapWith(Boolean),
      hidden: photos.hidden,
      createdAt: photos.createdAt,
    })
    .from(photos)
    .orderBy(desc(photos.createdAt), desc(photos.id));

  return (
    <>
      <PageHeader
        eyebrow="What guests sent"
        title="Photographs"
        actions={
          <Link
            href="/wall"
            className="inline-flex min-h-9 items-center gap-2 rounded-md border border-hairline-strong bg-card px-4 text-sm text-ink transition-colors hover:border-ink-faint"
          >
            <MonitorPlay className="size-4" aria-hidden />
            Open the wall
          </Link>
        }
      >
        <p className="mt-3 max-w-[70ch] text-sm text-ink-soft">
          Hiding a photograph takes it off the album and off the wall
          straight away. Nothing is ever deleted here, so a mis-tap costs
          you nothing.
        </p>
      </PageHeader>

      {!isStorageConfigured() && (
        <p className="mb-6 rounded-md border border-brass/30 bg-brass-tint/50 px-4 py-3 text-sm text-brass">
          Photo storage is not set up yet, so guests cannot add photographs
          and none can be shown. Their invitations say they can add them on
          the day. Setting it up is in DEPLOYMENT.md, under object storage.
        </p>
      )}

      {rows.length === 0 ? (
        <EmptyState
          title="No photographs yet"
          hint={
            isStorageConfigured()
              ? "They will appear here as guests add them from their invitation links."
              : "Guests can add them once photo storage is set up."
          }
        />
      ) : (
        <PlannerGallery photos={rows.map(toGalleryItem)} />
      )}
    </>
  );
}
