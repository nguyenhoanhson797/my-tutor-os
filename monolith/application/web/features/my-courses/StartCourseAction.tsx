"use client";

import { useTranslation } from "react-i18next";

import type { AccessibleCourse } from "@/shared/contracts/access";
import { Button } from "@/shared/ui";

/**
 * The action a shared course offers on My Courses. A course is only startable once it has a
 * published release: without one there is nothing to enroll in, so the control is a real disabled
 * button with the reason next to it, never a link that lands on a 404.
 */
export function StartCourseAction({
  course,
  busy,
  error,
  onStart,
}: {
  course: AccessibleCourse;
  busy: boolean;
  /** Failure of this card's own enrollment attempt. */
  error: string;
  onStart: () => void;
}) {
  const { t } = useTranslation();
  const explanationId = `shared-course-${course.id}-explanation`;

  return (
    <div className="flex w-full flex-col items-start gap-1.5 sm:w-auto sm:items-end">
      <Button
        type="button"
        variant="primary"
        size="sm"
        loading={busy}
        disabled={busy || !course.release_id}
        aria-describedby={!course.release_id ? explanationId : undefined}
        onClick={onStart}
      >
        {t("Start learning")}
      </Button>
      {!course.release_id ? (
        <p
          id={explanationId}
          className="max-w-reading text-xs text-muted-foreground sm:text-right"
        >
          {t(
            "This course has no published lessons yet, so there is nothing to start. Ask the person who shared it to publish it.",
          )}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs text-destructive-soft-foreground sm:text-right">
          {error}
        </p>
      ) : null}
    </div>
  );
}
