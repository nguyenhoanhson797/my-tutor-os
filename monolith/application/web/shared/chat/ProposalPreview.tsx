"use client";

import { useTranslation } from "react-i18next";

import type { ProposalFieldChange, ProposalPreview as Preview } from "./proposal";

const SCOPE_LABEL: Record<ProposalFieldChange["scope"], string> = {
  course: "Course",
  module: "Module",
  lesson: "Lesson",
};

const FIELD_LABEL: Record<string, string> = {
  title: "Title",
  description: "Description",
  level: "Level",
  objectives: "Objectives",
  estimated_minutes: "Estimated minutes",
  difficulty: "Difficulty",
  topics: "Topics",
};

/**
 * What a change looks like before the person accepts it: a new course's modules, each opening onto
 * its lessons; a path's courses before and after; or each field an edit replaces. The first module
 * opens and the rest stay closed. Native details and summary give the keyboard and screen-reader
 * behaviour without extra wiring.
 */
export function ProposalPreview({ preview }: { preview: Preview }) {
  const { t } = useTranslation();

  if (preview.kind === "outline") {
    return (
      <div className="flex flex-col gap-1.5">
        {preview.modules.map((module, index) => (
          <details
            key={`${index}:${module.title}`}
            open={index === 0}
            className="min-w-0 rounded-control border border-border bg-muted px-2.5 py-1.5"
          >
            <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 text-xs font-strong text-foreground">
              <span className="min-w-0 break-words">{module.title}</span>
              <span className="shrink-0 font-normal text-muted-foreground">
                {t("Lessons: {{count}}", { count: module.lessons.length })}
              </span>
            </summary>
            {module.lessons.length ? (
              <ol className="mt-1.5 list-decimal space-y-0.5 pl-5 text-xs text-muted-foreground">
                {module.lessons.map((lesson, lessonIndex) => (
                  <li key={`${lessonIndex}:${lesson}`} className="break-words">
                    {lesson}
                  </li>
                ))}
              </ol>
            ) : null}
          </details>
        ))}
      </div>
    );
  }

  if (preview.kind === "courses") {
    return (
      <div className="grid grid-cols-2 gap-2 text-xs">
        <CourseColumn label={t("Before")} titles={preview.before} empty={t("None yet")} />
        <CourseColumn label={t("After")} titles={preview.after} empty={t("None yet")} />
      </div>
    );
  }

  return (
    <ul className="flex flex-col gap-1.5">
      {preview.fields.map((row, index) => (
        <li key={`${index}:${row.scope}:${row.field}`} className="min-w-0 space-y-0.5 text-xs">
          <p className="break-words font-strong text-foreground">
            {t("{{scope}}: {{field}}", {
              scope: t(SCOPE_LABEL[row.scope]),
              field: t(FIELD_LABEL[row.field] ?? row.field),
            })}
          </p>
          <p className="break-words text-muted-foreground">
            <span className="font-strong">{t("Before")}: </span>
            {row.before || t("None yet")}
          </p>
          <p className="break-words text-muted-foreground">
            <span className="font-strong">{t("After")}: </span>
            {row.after || t("None yet")}
          </p>
        </li>
      ))}
    </ul>
  );
}

function CourseColumn({
  label,
  titles,
  empty,
}: {
  label: string;
  titles: string[];
  empty: string;
}) {
  return (
    <div className="min-w-0">
      <p className="font-strong text-muted-foreground">{label}</p>
      {titles.length ? (
        <ul className="list-disc space-y-0.5 pl-4 text-foreground">
          {titles.map((title, index) => (
            <li key={`${index}:${title}`} className="break-words">
              {title}
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground">{empty}</p>
      )}
    </div>
  );
}
