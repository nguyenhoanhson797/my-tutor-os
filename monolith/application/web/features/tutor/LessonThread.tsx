"use client";

import Link from "next/link";
import { useTranslation } from "react-i18next";

import type { AttemptView } from "@/features/learner-home/types";
import type { ChatMessage } from "@/features/learner-home/useLearnerChat";
import { LessonPractice } from "@/features/player/LessonPractice";
import { useLesson } from "@/features/player/useLessonSession";
import { BlockView } from "@/shared/blocks/BlockView";
import { ChatTimeline } from "@/shared/chat/ChatTimeline";
import { NavigationButtons, RememberedNote } from "@/shared/chat/NavigationButtons";
import { ProposalCard } from "@/shared/chat/ProposalCard";
import { useStoredActivity } from "@/shared/chat/storedActivity";
import { QuestionCard } from "@/shared/ui";

import type { StoredTurn, ThreadItem } from "./thread";
import styles from "./tutor.module.css";

function TurnView({ turn, onAnswer }: { turn: StoredTurn; onAnswer: (answer: string) => void }) {
  const { t } = useTranslation();
  // A stored turn replays its own event log; a view that carried a persisted
  // payload already has its rows.
  const stored = useStoredActivity(turn.activity ? null : turn.taskId);
  const activity = turn.activity ?? stored;

  return (
    <>
      {turn.turn === "chat" && turn.message ? (
        <div className={`${styles.bubble} ${styles.learner}`}>{turn.message}</div>
      ) : null}
      <div className={`${styles.bubble} ${styles.tutor}`}>
        {turn.question ? (
          <QuestionCard question={turn.question} onAnswer={onAnswer} disabled={turn.answered} />
        ) : activity?.length ? (
          <ChatTimeline items={activity} running={false} answer={turn.reply} />
        ) : (
          turn.reply
        )}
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
 */
export function LessonThread({
  items,
  unsaved,
  running,
  error,
  nextLesson,
  onSubmitted,
  onAnswer,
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
}) {
  const { t } = useTranslation();
  const session = useLesson();
  const { enrollmentId, assetRefs, responses, practiceState, busy, answer, rate, saveReflection } =
    session;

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
          case "turn":
            return <TurnView key={item.key} turn={item.turn} onAnswer={onAnswer} />;
          case "closing":
            return (
              <section key={item.key} className={styles.blockCard} aria-label={t("Navigate")}>
                <p className={styles.navigateTitle}>{t("You have reached the end of this lesson.")}</p>
                <div className={styles.actions}>
                  {nextLesson ? (
                    <Link
                      href={`/learn/courses/${encodeURIComponent(enrollmentId)}/lessons/${encodeURIComponent(nextLesson.id)}`}
                      className={styles.actionPrimary}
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
          className={`${styles.bubble} ${message.role === "user" ? styles.learner : styles.tutor}`}
        >
          {message.question ? (
            <QuestionCard
              question={message.question}
              onAnswer={onAnswer}
              disabled={message.answered}
            />
          ) : message.role === "ai" && message.timeline?.length ? (
            <ChatTimeline items={message.timeline} running={running} answer={message.content} />
          ) : (
            message.content
          )}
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
