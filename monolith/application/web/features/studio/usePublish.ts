"use client";

import { useCallback, useMemo, useState } from "react";
import { useTranslation } from "react-i18next";
import { App } from "@/shared/ui/antd";
import type { ReleaseSummary, ValidationIssue } from "@/shared/contracts/platform";
import { PlatformApiError } from "@/shared/api/platform";
import { DraftSaveError } from "./draft/useCourseDraft";
import { getCourse, publishCourse, validateCourse } from "./api";
import { draftBlocked } from "./draftStatus";
import { allLessons } from "./model";
import { useStudioOptional } from "./StudioContext";
import type { CourseDraftController } from "./draft/useCourseDraft";

export interface PublishInput {
  courseId: string;
  draft: CourseDraftController;
  reload: () => void;
}

/**
 * The single publish path for the header button and the Settings tab. It
 * refuses blocked drafts, flushes the pending batch, validates before asking
 * for a release, and confirms what becomes live.
 */
export function usePublish(input?: PublishInput) {
  const { t } = useTranslation();
  const { modal, message } = App.useApp();
  const studio = useStudioOptional();
  const courseId = input?.courseId ?? studio?.courseId ?? "";
  const draft = input?.draft ?? studio?.draft ?? null;
  const reload = useMemo(
    () => input?.reload ?? studio?.reload ?? (() => undefined),
    [input?.reload, studio?.reload],
  );
  const [issues, setIssues] = useState<ValidationIssue[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // The release this session just published, so the caller can offer to start it.
  const [published, setPublished] = useState<ReleaseSummary | null>(null);

  const publish = useCallback(() => {
    if (busy || !draft) return;
    if (draftBlocked(draft.status)) {
      setError(t("Resolve the draft status before publishing."));
      return;
    }
    const lessonCount = allLessons(draft.content).length;
    modal.confirm({
      title: t("Publish this release?"),
      content: t("It becomes the live version learners see, with {{count}} lessons.", {
        count: lessonCount,
      }),
      okText: t("Publish"),
      cancelText: t("Cancel"),
      onOk: async () => {
        setBusy(true);
        setError("");
        setIssues([]);
        setPublished(null);
        try {
          await draft.flush();
          const report = await validateCourse(courseId);
          if (report.issues.length > 0) {
            setIssues(report.issues);
            return;
          }
          const fresh = await getCourse(courseId);
          const release = await publishCourse(courseId, fresh.revision);
          setPublished(release);
          message.success(t("Release published"));
          reload();
        } catch (caught) {
          if (caught instanceof DraftSaveError) {
            setError(t("Resolve the draft status before publishing."));
            return;
          }
          if (caught instanceof PlatformApiError && caught.status === 422) {
            const details = caught.details as { issues?: ValidationIssue[] };
            if (Array.isArray(details.issues)) {
              setIssues(details.issues);
              return;
            }
          }
          setError(t("The course could not be published. Please retry."));
        } finally {
          setBusy(false);
        }
      },
    });
  }, [busy, courseId, draft, message, modal, reload, t]);

  return {
    publish,
    issues,
    clearIssues: () => setIssues([]),
    error,
    busy,
    published,
  };
}
