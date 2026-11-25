"use client";

import { useTranslation } from "react-i18next";
import { Button } from "@/shared/ui/antd";
import Link from "next/link";
import { issueHref } from "../publish";
import { useStudio } from "../StudioContext";
import { draftBlocked } from "../draftStatus";
import { usePublish } from "../usePublish";
import { StartLearningAfterPublish } from "../StartLearningAfterPublish";

export function PublishAction() {
  const { t } = useTranslation();
  const { courseId, draft } = useStudio();
  const { publish, issues, error, busy, published } = usePublish();

  return (
    <div className="space-y-3">
      {published ? <StartLearningAfterPublish courseId={courseId} releaseId={published.id} /> : null}
      <Button
        type="primary"
        loading={busy}
        disabled={draftBlocked(draft.status)}
        onClick={() => publish()}
      >
        {t("Publish release")}
      </Button>
      {error ? <p className="text-sm text-destructive">{error}</p> : null}
      {issues.length > 0 ? (
        <div className="rounded-control border border-warning/40 bg-warning-surface p-3">
          <p className="text-sm font-label text-foreground">
            {t("This draft is not ready to publish")}
          </p>
          <ul className="mt-2 space-y-1">
            {issues.map((issue, index) => (
              <li key={`${issue.code}-${issue.path}-${index}`}>
                <Link
                  className="text-sm text-brand-text underline underline-offset-2"
                  href={issueHref(courseId, issue, draft.content)}
                >
                  {issue.message}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
