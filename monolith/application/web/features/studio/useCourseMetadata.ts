"use client";

import { useCallback, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  errorMessage,
  getCourse,
  patchCourse,
  type CourseMetadataPatch,
  type StudioCourse,
} from "./api";
import { useStudio } from "./StudioContext";
import { draftBlocked } from "./draftStatus";

/**
 * Course-level metadata is not covered by the typed draft ops (C7), so it is
 * saved through the whole-document PATCH and the T2.1 hook is remounted with a
 * fresh revision. Structural edits still go through dispatch only.
 */
export function useCourseMetadata() {
  const { t } = useTranslation();
  const { courseId, draft, reload } = useStudio();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const tail = useRef<Promise<void>>(Promise.resolve());

  const save = useCallback(
    (change: CourseMetadataPatch | ((fresh: StudioCourse) => CourseMetadataPatch)): Promise<void> => {
      const run = (async () => {
        await tail.current.catch(() => undefined);
        setSaving(true);
        setError("");
        try {
          if (draftBlocked(draft.status)) {
            throw new Error(t("Resolve the draft status before saving."));
          }
          await draft.flush();
          const fresh = await getCourse(courseId);
          // A builder merges into the course just read, so a queued save cannot undo a newer one.
          await patchCourse(courseId, fresh.revision, typeof change === "function" ? change(fresh) : change);
          reload();
        } catch (caught) {
          setError(errorMessage(caught, t("The course details could not be saved.")));
          throw caught;
        } finally {
          setSaving(false);
        }
      })();
      tail.current = run.catch(() => undefined);
      return run;
    },
    [courseId, draft, reload, t],
  );

  return { save, saving, error };
}
