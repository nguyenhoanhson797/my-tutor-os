"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";

import { InlineAlert, Stack } from "@/shared/ui";
import { SearchField } from "@/shared/ui/controls";

import { enrollmentForCourse, searchLearner } from "./api";
import type { EnrollmentSummaryView, LearnerSearchView } from "./types";

type SearchState =
  | { status: "idle" }
  | { status: "loading"; q: string }
  | { status: "ready"; q: string; data: LearnerSearchView }
  | { status: "error" };

const MIN_QUERY_LENGTH = 2;

/** Results read as links: token colour and an underline that is always visible, with a focus ring. */
const linkClass =
  "font-label text-brand-text underline underline-offset-4 hover:text-brand-strong focus:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-chip";

/**
 * Offline replacement for the agent composer: a note plus a course and lesson
 * search over what the learner can already open. Responses are applied only
 * when they belong to the latest search, so a slow earlier request cannot
 * overwrite a later one.
 */
export function OfflineSearch({
  enrollments,
}: {
  enrollments: EnrollmentSummaryView[] | null;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState("");
  const [state, setState] = useState<SearchState>({ status: "idle" });
  const latestRequest = useRef(0);

  // Results that arrive after unmount must not touch state.
  useEffect(() => {
    return () => {
      latestRequest.current += 1;
    };
  }, []);

  function runSearch(raw: string) {
    const q = raw.trim();
    if (q.length < MIN_QUERY_LENGTH) return;
    const request = ++latestRequest.current;
    setState({ status: "loading", q });
    searchLearner(q).then(
      data => {
        if (request === latestRequest.current) setState({ status: "ready", q, data });
      },
      () => {
        if (request === latestRequest.current) setState({ status: "error" });
      },
    );
  }

  const showsResults = state.status === "loading" || state.status === "ready";

  return (
    <Stack gap={3}>
      <InlineAlert tone="info">
        {t("Your agent is offline. Everything below still works.")}
      </InlineAlert>
      {/*
        The status region sits inside this wrapper rather than in the Stack, so an idle
        (empty) region adds no gap. It stays mounted, so screen readers announce changes.
      */}
      <div className="flex flex-col">
        <SearchField
          label={t("Search your courses and lessons")}
          value={query}
          onChange={setQuery}
          onSearch={runSearch}
        />

        {/* Mounted while idle so screen readers announce the loading text and results when they change. */}
        <div role="status" aria-label={t("Search results")} className={showsResults ? "mt-3" : undefined}>
          {state.status === "loading" ? (
            <p className="text-sm text-muted-foreground">{t("Searching…")}</p>
          ) : null}

          {state.status === "ready" ? (
            <SearchResults data={state.data} q={state.q} enrollments={enrollments} />
          ) : null}
        </div>
      </div>

      {state.status === "error" ? (
        <InlineAlert tone="danger">
          {t("Search could not be loaded. Try again.")}
        </InlineAlert>
      ) : null}
    </Stack>
  );
}

function SearchResults({
  data,
  q,
  enrollments,
}: {
  data: LearnerSearchView;
  q: string;
  enrollments: EnrollmentSummaryView[] | null;
}) {
  const { t } = useTranslation();

  if (data.courses.length === 0 && data.lessons.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("No matches in your courses.")}{" "}
        <Link href={`/search?q=${encodeURIComponent(q)}`} className={linkClass}>
          {t("Search the catalog")}
        </Link>
      </p>
    );
  }

  return (
    <Stack gap={4}>
      {data.courses.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-strong text-foreground">{t("Courses")}</h3>
          <ul className="flex flex-col gap-1.5">
            {data.courses.map(course => {
              // Unknown enrollments (null) cannot tell an enrolled course from an
              // unenrolled one, so show the title without a destination.
              if (enrollments === null) {
                return (
                  <li key={course.id}>
                    <span className="text-sm font-label text-foreground">{course.title}</span>
                  </li>
                );
              }
              const enrollment = enrollmentForCourse(enrollments, course.id);
              const href = enrollment
                ? `/learn/courses/${enrollment.id}`
                : `/search?q=${encodeURIComponent(course.title)}`;
              return (
                <li key={course.id}>
                  <Link href={href} className={linkClass}>
                    {course.title}
                  </Link>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}

      {data.lessons.length > 0 ? (
        <section className="flex flex-col gap-2">
          <h3 className="text-sm font-strong text-foreground">{t("Lessons")}</h3>
          <ul className="flex flex-col gap-1.5">
            {data.lessons.map(lesson => {
              const enrollment = enrollmentForCourse(enrollments, lesson.course_id);
              const context = `${lesson.module_title} · ${lesson.course_title}`;
              return (
                <li key={lesson.lesson_id} className="flex flex-col">
                  {enrollment ? (
                    <Link
                      href={`/learn/courses/${enrollment.id}/lessons/${lesson.lesson_id}`}
                      className={linkClass}
                    >
                      {lesson.title}
                    </Link>
                  ) : (
                    <span className="text-sm font-label text-foreground">{lesson.title}</span>
                  )}
                  <span className="text-xs text-muted-foreground">{context}</span>
                </li>
              );
            })}
          </ul>
        </section>
      ) : null}
    </Stack>
  );
}
