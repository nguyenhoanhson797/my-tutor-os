"use client";

import { useTranslation } from "react-i18next";

import { Badge, Button } from "@/shared/ui";

import { coursePath, signUpForCourseHref, startLearningHref } from "./links";
import { ListingCard } from "./ListingCard";
import type { ListingView } from "./types";

export interface CourseCardProps {
  listing: ListingView;
  enrolled: boolean;
  enrollmentId?: string;
  signedIn: boolean;
  enrolling?: boolean;
  onEnroll: (listing: ListingView) => void;
}

/**
 * One course card. It owns the enrollment/navigation policy and hands the
 * presentation to the shared ListingCard, so the path card stays identical
 * without a second copy of the markup.
 */
export function CourseCard({
  listing,
  enrolled,
  enrollmentId,
  signedIn,
  enrolling = false,
  onEnroll,
}: CourseCardProps) {
  const { t } = useTranslation();
  const popular = listing.rating_count >= 5;
  const coverBadge = popular ? ("popular" as const) : ("free" as const);

  let action: React.ReactNode;
  if (enrolled && enrollmentId) {
    action = (
      <Button block href={startLearningHref(enrollmentId)}>
        {t("Start learning")}
      </Button>
    );
  } else if (!signedIn) {
    action = (
      <Button block href={signUpForCourseHref(listing.id)}>
        {t("Enroll now")}
      </Button>
    );
  } else if (listing.release_id) {
    action = (
      <Button block loading={enrolling} onClick={() => onEnroll(listing)}>
        {t("Enroll now")}
      </Button>
    );
  } else {
    action = (
      <Button block variant="secondary" href={coursePath(listing.id)}>
        {t("View course")}
      </Button>
    );
  }

  return (
    <ListingCard
      listing={listing}
      variant="course"
      href={coursePath(listing.id)}
      badge={
        coverBadge === "popular" ? (
          <Badge tone="warning" className="shadow-card">
            {t("Popular")}
          </Badge>
        ) : (
          <Badge tone="success" className="shadow-card">
            {t("Free")}
          </Badge>
        )
      }
      action={action}
    />
  );
}
