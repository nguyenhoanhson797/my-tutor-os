"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";

import type { AttemptView } from "@/features/learner-home/types";
import type { ChatMessage } from "@/features/learner-home/useLearnerChat";
import { LessonPractice } from "@/features/player/LessonPractice";
import { useLessonPrefetch } from "@/features/player/useLessonPrefetch";
import { useLesson } from "@/features/player/useLessonSession";
import { BlockView } from "@/shared/blocks/BlockView";
import { AssistantMarkdown } from "@/shared/chat/AssistantMarkdown";
import { ChatTimeline } from "@/shared/chat/ChatTimeline";
import { NavigationButtons, RememberedNote } from "@/shared/chat/NavigationButtons";
import { ProposalCard } from "@/shared/chat/ProposalCard";
import { DeferredQuizCard as QuizCard } from "@/shared/chat/DeferredQuizCard";
import { applyQuizTurn } from "@/shared/chat/quiz";
import type { ChatQuiz, QuizAnswer, QuizResult, QuizTurnState } from "@/shared/chat/quiz";
import { QuestionCard } from "@/shared/ui";

import type { StoredTurn, ThreadItem } from "./thread";
import styles from "./tutor.module.css";

/** Every stored turn in the thread, oldest first, so the newest one can be told apart. */
function storedTurns(items: ThreadItem[]): StoredTurn[] {
  const turns = items.flatMap(item => (item.kind === "turn" ? [item.turn] : []));
  return [...turns].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
}

/** The verdicts every stored turn carries, by quiz id: the grading turn may be a later turn. */
function verdictsFor(
  turns: StoredTurn[],
): Record<string, { result?: QuizResult; failed?: boolean }> {
  const found: Record<string, { result?: QuizResult; failed?: boolean }> = {};
  for (const turn of turns) {
    for (const result of turn.quizResults ?? []) found[result.quiz_id] = { result };
  }
  return found;
}

function TurnView({
  turn,
  quiz,
  quizDisabled,
  running,
  onAnswer,
  onSubmitQuiz,
}: {
  turn: StoredTurn;
  /** The card this turn presented, with this session's submit and any verdict applied. */
  quiz: ChatQuiz | undefined;
  /** A later turn followed the card, so the learner has moved on and it cannot be answered. */
  quizDisabled: boolean;
  running: boolean;
  onAnswer: (answer: string) => void;
  onSubmitQuiz: (quizId: string, answers: QuizAnswer[], summary: string) => void;
}) {
  const { t } = useTranslation();
  // The timeline rows came with the thread read, reduced on the server; nothing is read per turn.
  const activity = turn.activity;

  return (
    <>
      {turn.turn === "chat" && turn.message ? (
        <div className={`${styles.bubble} ${styles.learner}`}>{turn.message}</div>
      ) : null}
      <div className={`${styles.bubble} ${styles.tutor} ${quiz ? styles.cardTurn : ""}`}>
        {turn.question ? (
          <QuestionCard question={turn.question} onAnswer={onAnswer} disabled={turn.answered} />
        ) : activity?.length ? (
          <ChatTimeline items={activity} running={false} answer={turn.reply} />
        ) : (
          <AssistantMarkdown text={turn.reply} />
        )}
        {quiz ? (
          <div className="mt-2">
            <QuizCard
              quiz={quiz}
              running={running}
              disabled={quizDisabled}
              onSubmit={onSubmitQuiz}
            />
          </div>
        ) : null}
        {turn.remembered.map(fact => (
          <p key={`${fact.category}:${fact.text}`} className={styles.remembered}>
            {t("Remembered: {{text}}", { text: fact.text })}
          </p>
        ))}
      </div>
    </>
  );
}

/**
 * The messages of a lesson thread, in order: the opener, the lesson's blocks as the tutor says them,
 * stored turns beside the block they were about, then this session's unsaved messages. Questions
 * and other cards answer through the same session store as the lesson page.
 *
 * A quiz card comes from the stored thread view: the turn that presented it carries the card as
 * `quiz`, and the turn that graded it carries the verdicts as `quizResults`. A reload reads both
 * from the thread, not from a turn's event log.
 */
export function LessonThread({
  items,
  unsaved,
  running,
  error,
  nextLesson,
  onSubmitted,
  onAnswer,
  onSubmitQuiz,
  quizState,
}: {
  items: ThreadItem[];
  /** The turn in flight, or one that failed; replaced by the stored turn once it is saved. */
  unsaved: ChatMessage[];
  /** True while a turn is in flight: its tool rows are still running. */
  running: boolean;
  error: string;
  nextLesson: { id: string; title: string } | undefined;
  onSubmitted: (attempt: AttemptView) => void;
  /** Sends a question card's option as the next turn. */
  onAnswer: (answer: string) => void;
  /** Sends a quiz card's answers as the next turn. */
  onSubmitQuiz: (quizId: string, answers: QuizAnswer[], summary: string) => void;
  /** What this session did with the cards it submitted, by quiz id. */
  quizState: QuizTurnState;
}) {
  const { t } = useTranslation();
  const session = useLesson();
  const { enrollmentId, assetRefs, responses, practiceState, busy, answer, rate, saveReflection } =
    session;
  // Hovering or focusing the closing card's next-lesson link warms that lesson's bootstrap.
  const prefetchLesson = useLessonPrefetch(enrollmentId, session.lessonId).handlersFor;

  const turns = storedTurns(items);
  const newestTurnId = turns.length ? turns[turns.length - 1].taskId : null;
  const verdicts = verdictsFor(turns);

  return (
    <>
      {items.map(item => {
        switch (item.kind) {
          case "opener":
            return (
              <div key={item.key} className={`${styles.bubble} ${styles.tutor}`}>
                {item.resumed ? (
                  t("Welcome back. Pick up where you left off.")
                ) : (
                  <>
                    <span className={styles.openerTitle}>
                      {t("Today: {{lesson}}", { lesson: item.title })}
                    </span>
                    {item.sections > 0 ? (
                      <span className={styles.openerMeta}>
                        {t("Sections: {{sections}} · Questions: {{questions}}", {
                          sections: item.sections,
                          questions: item.questions,
                        })}
                      </span>
                    ) : null}
                  </>
                )}
              </div>
            );
          case "label":
            return (
              <h2 key={item.key} id={`block-${item.blockId}`} className={styles.sectionLabel}>
                {item.text}
              </h2>
            );
          case "block":
            if (item.block.type.startsWith("quiz.")) {
              return (
                <section
                  key={item.key}
                  id={`block-${item.block.id}`}
                  className={styles.blockCard}
                  aria-label={t("Practice")}
                >
                  <LessonPractice blockId={item.block.id} surface="inline" onSubmitted={onSubmitted} />
                </section>
              );
            }
            if (item.card) {
              return (
                <section key={item.key} id={`block-${item.block.id}`} className={styles.blockCard}>
                  <BlockView
                    block={item.block}
                    mode="learner"
                    surface="inline"
                    assetRefs={assetRefs}
                    response={responses[item.block.id]}
                    practice={practiceState[item.block.id]}
                    practiceDisabled={busy}
                    onAnswer={response => answer(item.block.id, response)}
                    onRate={(cardId, confidence) => void rate(item.block.id, cardId, confidence)}
                    onReflection={text => void saveReflection(item.block.id, text)}
                  />
                </section>
              );
            }
            return (
              <div key={item.key} id={`block-${item.block.id}`} className={styles.message}>
                <BlockView
                  block={item.block}
                  mode="learner"
                  surface="inline"
                  assetRefs={assetRefs}
                  response={responses[item.block.id]}
                />
              </div>
            );
          case "turn": {
            const card = item.turn.quiz;
            const quiz = card ? applyQuizTurn(card, quizState, verdicts[card.card.quiz_id]) : undefined;
            // Only the newest turn's card can be answered; a later turn means the learner
            // already moved on. A card this session submitted keeps its checking and verdict
            // states, which is how the grading turn's reply reaches it.
            const answered = Boolean(quiz?.answers || quiz?.result || quiz?.failed);
            return (
              <TurnView
                key={item.key}
                turn={item.turn}
                quiz={quiz}
                quizDisabled={item.turn.taskId !== newestTurnId && !answered}
                running={running}
                onAnswer={onAnswer}
                onSubmitQuiz={onSubmitQuiz}
              />
            );
          }
          case "closing":
            return (
              <section key={item.key} className={styles.blockCard} aria-label={t("Navigate")}>
                <p className={styles.navigateTitle}>{t("You have reached the end of this lesson.")}</p>
                <div className={styles.actions}>
                  {nextLesson ? (
                    <Link
                      href={`/learn/courses/${encodeURIComponent(enrollmentId)}/lessons/${encodeURIComponent(nextLesson.id)}`}
                      className={styles.actionPrimary}
                      {...prefetchLesson(nextLesson.id)}
                    >
                      {t("Resume lesson")}
                    </Link>
                  ) : (
                    <Link
                      href={`/learn/courses/${encodeURIComponent(enrollmentId)}`}
                      className={styles.actionPrimary}
                    >
                      {t("Back to course")}
                    </Link>
                  )}
                </div>
              </section>
            );
        }
      })}

      {unsaved.map(message => (
        <div
          key={message.key}
          className={`${styles.bubble} ${
            message.role === "user" ? styles.learner : styles.tutor
          } ${message.quiz ? styles.cardTurn : ""}`}
        >
          {message.question ? (
            <QuestionCard
              question={message.question}
              onAnswer={onAnswer}
              disabled={message.answered}
            />
          ) : message.role === "ai" && message.timeline?.length ? (
            <ChatTimeline items={message.timeline} running={running} answer={message.content} />
          ) : message.role === "ai" ? (
            <AssistantMarkdown text={message.content} streaming={running} />
          ) : (
            message.content
          )}
          {message.quiz ? (
            <div className="mt-2">
              {/* A running turn cannot accept a second submit, same as on the home card. */}
              <QuizCard quiz={message.quiz} running={running} onSubmit={onSubmitQuiz} />
            </div>
          ) : null}
          {message.proposal ? (
            <div className="mt-2">
              <ProposalCard proposal={message.proposal} ready={message.proposalReady !== false} />
            </div>
          ) : null}
          {message.navigations?.length ? (
            <div className="mt-2">
              <NavigationButtons items={message.navigations} />
            </div>
          ) : null}
          {message.remembered?.length ? (
            <div className="mt-2">
              <RememberedNote facts={message.remembered} />
            </div>
          ) : null}
        </div>
      ))}
      {error ? (
        <p role="alert" className={styles.feedback}>
          {error}
        </p>
      ) : null}
      {session.actionError ? (
        <p role="alert" className={styles.feedback}>
          {session.actionError}
        </p>
      ) : null}
    </>
  );
}
