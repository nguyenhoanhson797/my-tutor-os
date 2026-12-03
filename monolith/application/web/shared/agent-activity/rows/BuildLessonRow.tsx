"use client";

/**
 * `build.lesson` (memo §3): the lesson title, its state, and the reason on a
 * failure. The state is the build fold's own vocabulary, so a lesson the build
 * panel calls "Writing quiz" reads the same here.
 */

import { useTranslation } from "react-i18next";

import { RowLine, type RowKindProps } from "./RowLine";

const STATE_LABEL: Record<string, string> = {
  queued: "Queued",
  writing: "Writing",
  authoring_quiz: "Writing quiz",
  reviewing: "Reviewing",
  revising: "Revising",
  done: "Done",
  failed: "Failed",
};

export function BuildLessonRow(props: RowKindProps) {
  const { t } = useTranslation("activity");
  const state = props.row.lesson?.state ?? "queued";
  const title = props.row.lesson?.title ?? props.row.title;
  return (
    <RowLine
      {...props}
      label={t("lesson")}
      title={`${title} · ${t(STATE_LABEL[state] ?? "Queued")}`}
      meta={
        props.row.status === "failed" ? (
          <span className="text-destructive">{props.row.lesson?.reason ?? t("Failed")}</span>
        ) : undefined
      }
    />
  );
}
