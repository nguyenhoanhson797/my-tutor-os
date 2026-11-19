"use client";

import { useTranslation } from "react-i18next";

import { Badge, Button } from "@/shared/ui";

import { pathPath } from "./links";
import { ListingCard } from "./ListingCard";
import type { ListingView } from "./types";

export interface PathCardProps {
  listing: ListingView;
}

/**
 * One learning-path card. A path is followed, never enrolled, so the only
 * action links to the path page. The card markup is shared with CourseCard.
 */
export function PathCard({ listing }: PathCardProps) {
  const { t } = useTranslation();

  return (
    <ListingCard
      listing={listing}
      variant="path"
      href={pathPath(listing.id)}
      badge={
        <Badge tone="info" className="shadow-card">
          {t("Learning path")}
        </Badge>
      }
      action={
        <Button block variant="secondary" href={pathPath(listing.id)}>
          {t("View path")}
        </Button>
      }
    />
  );
}
