"use client";

import { useTranslation } from "react-i18next";
import { useRouter } from "next/navigation";
import { Alert, Button } from "@/shared/ui/antd";
import { useCatalogEnrollments } from "@/features/market/useCatalogEnrollments";

/**
 * Right after a publish the creator can start the new release the way a learner does: enroll in
 * that release, then open the course. Enrolling needs no sharing or catalog listing, because the
 * creator may always read their own release.
 */
export function StartLearningAfterPublish({
  courseId,
  releaseId,
}: {
  courseId: string;
  releaseId: string;
}) {
  const { t } = useTranslation();
  const router = useRouter();
  const { enroll, enrollingId, error } = useCatalogEnrollments({ loadList: false });

  async function start() {
    const created = await enroll({ id: courseId, release_id: releaseId });
    if (created) router.push(`/learn/courses/${encodeURIComponent(created.id)}`);
  }

  return (
    <div className="space-y-2 rounded-card border border-border bg-accent p-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <p className="text-sm text-foreground">
          {t("Your release is live. Start learning to see it the way learners do.")}
        </p>
        <Button type="primary" loading={enrollingId === courseId} onClick={() => void start()}>
          {t("Start learning")}
        </Button>
      </div>
      {error ? <Alert type="error" showIcon message={error} /> : null}
    </div>
  );
}
