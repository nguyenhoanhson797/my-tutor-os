"use client";

import { useEffect } from "react";
import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button, buttonClass, InlineAlert, LessonOrdinalChip } from "@/shared/ui";
import { BlockView } from "@/shared/blocks/BlockView";

import { LessonPractice } from "./LessonPractice";
import { BlockNote } from "./BlockNote";
import { useLesson } from "./useLessonSession";
import { lessonBlockWidthClass } from "./lessonBlockWidth";

/**
 * Until the docked tutor has been reviewed on real lessons, the drawer layout
 * stays the default and the dock is opt-in.
 */
const TUTOR_MODE = process.env.NEXT_PUBLIC_TUTOR_MODE === "true";

const primary = buttonClass({ variant: "primary" });
const secondary = buttonClass({ variant: "secondary" });

/**
 * The reading face of a lesson inside the player frame. It owns no chrome:
 * the compact bar keeps the course, lesson and progress, and the side panels
 * keep the outline and the tutor, so this column can use the whole width the
 * panels leave. It does carry the lesson's ordinal in its own header, so the
 * place in the course reads at every width, including the phone bar that has
 * no room for the chip.
 */
export function LessonArticle() {
  const { t } = useTranslation();
  const session = useLesson();
  const {
    enrollmentId,
    data,
    blocks,
    quizBlocks,
    practiceState,
    assetRefs,
    responses,
    flatLessons,
    currentIndex,
    lessonNumber,
    lessonTotal,
    moduleTitle,
    notice,
    actionError,
    busy,
    answer,
    rate,
    saveReflection,
    markRead,
    setVisibleBlock,
  } = session;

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
    const hash = window.location.hash.replace(/^#/, "");
    if (!hash) return;
    document.getElementById(hash)?.scrollIntoView?.({ block: "start" });
  }, []);

  if (!data) return null;

  return (
    <div className="mx-auto w-full max-w-content-feature px-4 py-6 sm:px-6 lg:py-8">
      <header>
        <div className="rounded-panel bg-gradient-hero p-card-lg text-hero-foreground">
          {lessonNumber > 0 ? (
            <LessonOrdinalChip
              number={lessonNumber}
              total={lessonTotal}
              className="mb-2"
            />
          ) : null}
          {moduleTitle ? (
            <p className="text-sm text-hero-muted-foreground">
              {t("Module {{title}}", { title: moduleTitle })}
            </p>
          ) : null}
          <h1 className="mt-1 text-heading-1">{data.lesson.title}</h1>
          {quizBlocks.length > 0 ? (
            <p className="mt-2 text-sm text-hero-muted-foreground">
              {t("{{count}} attempts per assessment", {
                count: data.assessment_policy.max_attempts,
              })}
            </p>
          ) : null}
        </div>
      </header>

      {(notice || actionError) && (
        <div className="mx-auto mt-4 max-w-reading">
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
                className="relative mx-auto w-full max-w-reading scroll-mt-6 rounded-card border border-border bg-card p-panel"
              >
                <BlockNote block={block} />
                <LessonPractice blockId={block.id} />
              </section>
            );
          }
          return (
            <div
              key={block.id}
              id={`block-${block.id}`}
              className={`relative mx-auto w-full scroll-mt-6 ${lessonBlockWidthClass(block.type)}`}
            >
              <BlockNote block={block} />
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
          <p className="mx-auto max-w-reading text-sm text-muted-foreground">
            {t(
              "Answers are graded on the server. Selecting an option does not submit or complete a question.",
            )}
          </p>
        ) : null}
      </div>

      <footer className="mt-8 flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-center sm:justify-between">
        <Button type="primary" disabled={busy} onClick={() => void markRead()}>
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
    </div>
  );
}
