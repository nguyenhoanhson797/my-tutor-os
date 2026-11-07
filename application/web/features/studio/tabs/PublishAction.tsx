"use client";

import { useTranslation } from "react-i18next";
import { Button } from "@/shared/ui/antd";
import Link from "next/link";
import { issueHref } from "../publish";
import { useStudio } from "../StudioContext";
import { draftBlocked } from "../draftStatus";
import { usePublish } from "../usePublish";

export function PublishAction() {
  const { t } = useTranslation();
  const { courseId, draft } = useStudio();
  const { publish, issues, error, busy } = usePublish();

  return (
    <div className="space-y-3">
      <Button
        type="primary"
        loading={busy}
        disabled={draftBlocked(draft.status)}
        onClick={() => publish()}
      >
        {t("Publish release")}
      </Button>
      {error ? <p className="text-sm text-[var(--destructive)]">{error}</p> : null}
      {issues.length > 0 ? (
        <div className="rounded-lg border border-[var(--warning)]/40 bg-[var(--warning-surface)] p-3">
          <p className="text-sm font-medium text-[var(--foreground)]">
            {t("This draft is not ready to publish")}
          </p>
          <ul className="mt-2 space-y-1">
            {issues.map((issue, index) => (
              <li key={`${issue.code}-${issue.path}-${index}`}>
                <Link
                  className="text-sm text-[var(--primary)] underline underline-offset-2"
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
