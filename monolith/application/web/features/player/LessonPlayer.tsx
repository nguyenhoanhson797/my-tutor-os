"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight, MessageCircle } from "lucide-react";
import { Button, Skeleton } from "@/shared/ui/antd";
import { useTranslation } from "react-i18next";

import { PageContainer, ProgressBar, buttonClass, InlineAlert, SegmentedControl } from "@/shared/ui";
import { BlockView } from "@/shared/blocks/BlockView";

import { LessonPractice } from "./LessonPractice";
import { AiTutorDrawer } from "./AiTutorDrawer";
import { NotesPanel } from "./NotesPanel";
import { LessonSessionProvider, useLesson } from "./useLessonSession";

const primary = buttonClass({ variant: "primary" });
const secondary = buttonClass({ variant: "secondary" });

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
    release,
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
      <PageContainer>
        <div role="status" aria-label={t("Loading…")}>
          <Skeleton active paragraph={{ rows: 10 }} />
        </div>
      </PageContainer>
    );
  }

  if (session.status === "error" || !data) {
    return (
      <PageContainer>
        <Link
          href={`/learn/courses/${encodeURIComponent(enrollmentId)}`}
          className="inline-flex items-center gap-1.5 text-sm text-brand-text hover:underline"
        >
          <ArrowLeft size={15} aria-hidden="true" />
          {t("Back to course")}
        </Link>
        <InlineAlert appearance="surface" tone="danger" className="mt-4 rounded-control bg-destructive-surface p-3 text-sm text-destructive-soft-foreground">
          {t("Lesson could not be loaded.")}
        </InlineAlert>
      </PageContainer>
    );
  }

  return (
    <PageContainer>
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
            <SegmentedControl<"lesson" | "tutor">
              label={t("Lesson view")}
              value="lesson"
              onChange={next => {
                if (next === "tutor") onSwitchMode();
              }}
              options={[
                { value: "lesson", label: t("Read") },
                { value: "tutor", label: t("Guided") },
              ]}
            />
          ) : null}
          <Button
            icon={<MessageCircle size={16} />}
            onClick={() => setTutorOpen(true)}
            aria-label={t("Ask Tutor")}
          >
            {t("Ask Tutor")}
          </Button>
        </div>
      </div>

      <article className="mx-auto max-w-reading">
        {/* The learner's bearings stay on screen: a jump to #block-<id> lands mid-lesson. The blocks'
            scroll-mt-24 clears this bar. */}
        <div className="sticky top-0 z-10 border-b border-border bg-surface py-2">
          <p className="truncate text-sm font-label text-foreground">
            {[release.status === "ready" ? release.data.title : "", moduleTitle, data.lesson.title]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <div className="mt-1 flex items-center gap-3">
            <span className="shrink-0 text-xs text-muted-foreground">
              {t("{{done}} of {{total}} blocks completed", { done, total })}
            </span>
            <ProgressBar
              className="flex-1"
              value={total ? Math.round((done / total) * 100) : 0}
              label={t("Lesson progress")}
            />
          </div>
        </div>

        <header className="mt-3">
          <div className="rounded-panel bg-gradient-hero p-card-lg text-hero-foreground">
            {moduleTitle ? (
              <p className="text-sm text-hero-muted-foreground">
                {t("Module {{title}}", { title: moduleTitle })}
              </p>
            ) : null}
            <h1 className="mt-1 text-heading-1">{data.lesson.title}</h1>
            {quizBlocks.length > 0 ? (
              <p className="mt-2 text-sm text-hero-muted-foreground">
                {t("{{count}} attempts per assessment", { count: data.assessment_policy.max_attempts })}
              </p>
            ) : null}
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
              <InlineAlert appearance="plain" tone="danger">
                {actionError}
              </InlineAlert>
            ) : null}
          </div>
        )}

        <div className="mt-6 space-y-6 rounded-card border border-border bg-card p-panel">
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
                  className="scroll-mt-24 rounded-card border border-border bg-card p-panel"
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

      <footer className="mx-auto mt-8 flex max-w-reading flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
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
    </PageContainer>
  );
}
