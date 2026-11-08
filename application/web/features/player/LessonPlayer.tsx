"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, MessageCircle, Sparkles } from "lucide-react";
import { Button, Progress, Skeleton } from "@/shared/ui/antd";
import { useTranslation } from "react-i18next";

import { filledEdge } from "@/shared/ui";
import { BlockView } from "@/shared/blocks/BlockView";

import { LessonPractice } from "./LessonPractice";
import { AiTutorDrawer } from "./AiTutorDrawer";
import { NotesPanel } from "./NotesPanel";
import { TutorDock } from "./TutorDock";
import { LessonSessionProvider, useLesson } from "./useLessonSession";

// Solid brand fill with the kit primary's control treatment and filled edge. Focus is an outline,
// not a ring, because an inset edge and a focus ring would share one ring variable.
const primary = `inline-flex h-9 items-center justify-center rounded-control bg-primary px-4 text-sm font-semibold text-primary-foreground shadow-control transition hover:brightness-95 focus:outline-none focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring ${filledEdge}`;
const secondary =
  "inline-flex h-9 items-center justify-center rounded-control border border-border px-4 text-sm font-medium text-foreground transition hover:bg-muted focus:outline-none focus-visible:ring-2 focus-visible:ring-ring";

/**
 * Until the docked tutor has been reviewed on real lessons, the drawer layout
 * stays the default and the dock is opt-in.
 */
const TUTOR_MODE = process.env.NEXT_PUBLIC_TUTOR_MODE === "true";

/**
 * The lesson route's entry point. The session lives here so a future mode
 * switch can mount a different layout over the same store.
 */
export function LessonPlayer({
  enrollmentId,
  lessonId,
}: {
  enrollmentId: string;
  lessonId: string;
}) {
  return (
    <LessonSessionProvider enrollmentId={enrollmentId} lessonId={lessonId}>
      <LessonLayout />
    </LessonSessionProvider>
  );
}

export function LessonLayout({ onSwitchMode }: { onSwitchMode?: () => void }) {
  const { t } = useTranslation();
  const session = useLesson();
  const {
    enrollmentId,
    data,
    blocks,
    quizBlocks,
    total,
    done,
    practiceState,
    assetRefs,
    attempts,
    responses,
    flatLessons,
    currentIndex,
    moduleTitle,
    busy,
    notice,
    actionError,
    run,
    answer,
    submitAttempt,
    rate,
    saveReflection,
    markRead,
    setVisibleBlock,
  } = session;
  const [tutorOpen, setTutorOpen] = useState(false);

  // The tutor answers about the block the learner is reading. Track the first
  // block touching the reading line; keep the last one when nothing intersects
  // (between blocks, or in a test environment without IntersectionObserver).
  useEffect(() => {
    if (typeof IntersectionObserver === "undefined") return;
    const nodes = blocks
      .map(block => document.getElementById(`block-${block.id}`))
      .filter((node): node is HTMLElement => !!node);
    if (nodes.length === 0) return;
    const observer = new IntersectionObserver(
      entries => {
        const hit = entries.find(entry => entry.isIntersecting);
        if (hit?.target.id) setVisibleBlock(hit.target.id.replace(/^block-/, ""));
      },
      { rootMargin: "-96px 0px -55% 0px", threshold: 0 },
    );
    nodes.forEach(node => observer.observe(node));
    return () => observer.disconnect();
  }, [blocks, setVisibleBlock]);

  // A link from the transcript ("Show me in the lesson") arrives with the block
  // hash; scroll to it once the lesson has actually rendered its cards.
  useEffect(() => {
    if (session.status !== "ready") return;
    const hash = window.location.hash.replace(/^#/, "");
    if (!hash) return;
    document.getElementById(hash)?.scrollIntoView?.({ block: "start" });
  }, [session.status]);

  if (session.status === "loading") {
    return (
      <main className="mx-auto w-full max-w-6xl px-4 py-6 lg:px-6">
        <div role="status" aria-label={t("Loading…")}>
          <Skeleton active paragraph={{ rows: 10 }} />
        </div>
      </main>
    );
  }

  if (session.status === "error" || !data) {
    return (
      <main className="mx-auto w-full max-w-6xl px-4 py-6 lg:px-6">
        <Link
          href={`/learn/courses/${encodeURIComponent(enrollmentId)}`}
          className="inline-flex items-center gap-1.5 text-sm text-brand-text hover:underline"
        >
          <ArrowLeft size={15} aria-hidden="true" />
          {t("Back to course")}
        </Link>
        <p role="alert" className="mt-4 rounded-control bg-destructive-surface p-3 text-sm text-destructive-soft-foreground">
          {t("Lesson could not be loaded.")}
        </p>
      </main>
    );
  }

  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 lg:px-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link
          href={`/learn/courses/${encodeURIComponent(enrollmentId)}`}
          className="inline-flex items-center gap-1.5 text-sm text-brand-text hover:underline"
        >
          <ArrowLeft size={15} aria-hidden="true" />
          {t("Back to course")}
        </Link>
        <div className="flex items-center gap-2">
          {onSwitchMode ? (
            <Button icon={<Sparkles size={16} />} onClick={onSwitchMode} aria-label={t("Tutor view")}>
              {t("Tutor view")}
            </Button>
          ) : null}
          <Button
            icon={<MessageCircle size={16} />}
            onClick={() => setTutorOpen(true)}
            aria-label={t("Open AI Companion")}
          >
            {t("AI Companion")}
          </Button>
        </div>
      </div>

      <article className="mx-auto max-w-[760px]">
        <header className="mt-3">
          {moduleTitle ? (
            <p className="text-sm text-muted-foreground">
              {t("Module {{title}}", { title: moduleTitle })}
            </p>
          ) : null}
          <h1 className="mt-1 text-3xl font-semibold tracking-tight text-foreground">
            {data.lesson.title}
          </h1>
          {quizBlocks.length > 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">
              {t("{{count}} attempts per assessment", { count: data.assessment_policy.max_attempts })}
            </p>
          ) : null}

          {/* Progress is a quiet line, not a card: reading first, tracking second. */}
          <div className="mt-4 flex items-center gap-3">
            <span className="text-xs text-muted-foreground">
              {t("{{done}} of {{total}} blocks completed", { done, total })}
            </span>
            <Progress
              className="flex-1"
              percent={total ? Math.round((done / total) * 100) : 0}
              showInfo={false}
              strokeColor="var(--color-brand)"
              aria-label={t("Lesson progress")}
            />
          </div>
        </header>

        {(notice || actionError) && (
          <div className="mt-4">
            {notice && !TUTOR_MODE ? (
              <p role="status" className="text-sm text-success">
                {notice}
              </p>
            ) : null}
            {actionError ? (
              <p role="alert" className="text-sm text-destructive">
                {actionError}
              </p>
            ) : null}
          </div>
        )}

        <div className="mt-6 space-y-6">
          {blocks.length === 0 ? (
            <p className="text-sm text-muted-foreground">{t("This lesson has no content yet.")}</p>
          ) : null}
          {blocks.map(block => {
            if (block.type.startsWith("quiz.")) {
              return (
                <section
                  key={block.id}
                  id={`block-${block.id}`}
                  aria-label={t("Practice")}
                  className="scroll-mt-24 rounded-card border border-border bg-card p-5"
                >
                  <LessonPractice blockId={block.id} />
                </section>
              );
            }
            return (
              <div key={block.id} id={`block-${block.id}`} className="scroll-mt-24">
                <BlockView
                  block={block}
                  mode="learner"
                  assetRefs={assetRefs}
                  response={responses[block.id]}
                  practice={practiceState[block.id]}
                  practiceDisabled={busy}
                  onAnswer={response => answer(block.id, response)}
                  onRate={(cardId, confidence) => void rate(block.id, cardId, confidence)}
                  onReflection={text => void saveReflection(block.id, text)}
                />
              </div>
            );
          })}
          {quizBlocks.length > 0 ? (
            <p className="text-sm text-muted-foreground">
              {t(
                "Answers are graded on the server. Selecting an option does not submit or complete a question.",
              )}
            </p>
          ) : null}
        </div>

        {/* Notes live inline in reading order; the dock stays a drawer on demand. */}
        <section aria-label={t("Lesson notes")} className="mt-8 border-t border-border pt-6">
          <NotesPanel />
        </section>
      </article>

      <footer className="mx-auto mt-8 flex max-w-[760px] flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
        <Button
          type="primary"
          disabled={busy}
          onClick={() => void markRead()}
        >
          {t("Mark lesson read")}
        </Button>
        <div className="flex flex-wrap items-center gap-2">
          {flatLessons[currentIndex - 1] ? (
            <Link
              href={`/learn/courses/${encodeURIComponent(enrollmentId)}/lessons/${encodeURIComponent(flatLessons[currentIndex - 1].id)}`}
              className={secondary}
            >
              <ArrowLeft size={15} aria-hidden="true" className="mr-1" />
              {t("Previous lesson")}
            </Link>
          ) : null}
          {flatLessons[currentIndex + 1] ? (
            <Link
              href={`/learn/courses/${encodeURIComponent(enrollmentId)}/lessons/${encodeURIComponent(flatLessons[currentIndex + 1].id)}`}
              className={primary}
            >
              {t("Next lesson")}
              <ArrowRight size={15} aria-hidden="true" className="ml-1" />
            </Link>
          ) : null}
        </div>
      </footer>

      <AiTutorDrawer open={tutorOpen} onClose={() => setTutorOpen(false)} />
    </main>
  );
}
