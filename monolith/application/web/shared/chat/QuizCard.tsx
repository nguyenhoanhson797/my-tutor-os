"use client";

import { useId, useState } from "react";
import { useTranslation } from "react-i18next";

import { Badge, Button } from "@/shared/ui";
import type { BadgeTone } from "@/shared/ui/Badge";
import { cn } from "@/shared/ui/styles";

import type { ChatQuiz, QuizAnswer, QuizVerdict } from "./quiz";

type TFn = (key: string, options?: Record<string, unknown>) => string;

const VERDICT_TONE: Record<QuizVerdict["verdict"], BadgeTone> = {
  correct: "success",
  partial: "warning",
  incorrect: "danger",
};

/** The verdict's badge text. Each label is a literal key so the locale audit can see it. */
function verdictLabel(verdict: QuizVerdict["verdict"], t: TFn): string {
  if (verdict === "correct") return t("Correct");
  if (verdict === "partial") return t("Partly correct");
  return t("Incorrect");
}

/**
 * A quiz the agent presented in the chat. The learner picks a choice or types a short answer
 * for every question; Submit stays off until each one is answered and no turn is running. After
 * Submit the card locks, shows "Checking...", then each question's verdict, feedback and a link
 * to the lesson block it came from, with the score. A submit the server rejected unlocks the card
 * with the failure shown and "Try again", keeping the learner's edits. Text from the model is
 * rendered as plain text.
 *
 * One component serves every surface: the home chat, the lesson dock and the guided lesson
 * thread. `compact` tightens it for the narrow dock; `disabled` closes a card whose turn a later
 * turn followed, so a reloaded lesson cannot answer it a second time.
 */
export function QuizCard({
  quiz,
  running,
  onSubmit,
  compact = false,
  disabled = false,
}: {
  quiz: ChatQuiz;
  /** True while a turn is in flight: a submit would be dropped, so it waits. */
  running: boolean;
  onSubmit: (quizId: string, answers: QuizAnswer[], summary: string) => void;
  /** Tighter padding and a stacked submit row, for a narrow panel. */
  compact?: boolean;
  /** The card is closed: a later turn followed it, so nothing can be changed or sent. */
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const { card, answers: submitted, result, failed } = quiz;
  // The card names its own enrollment, so a pointer resolves to the course the quiz came from.
  const enrollmentId = card.lesson_ref.enrollment_id;
  const titleId = useId();
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [texts, setTexts] = useState<Record<string, string>>({});
  const locked = Boolean(submitted) || disabled;
  const complete = card.questions.every(question =>
    question.kind === "choice"
      ? Boolean(choices[question.id])
      : Boolean(texts[question.id]?.trim()),
  );
  // A closed card never says it is checking: no answer of its own is on its way.
  const checking = locked && !disabled && !result && !failed;

  function submit() {
    if (locked || running || !complete) return;
    const answers: QuizAnswer[] = card.questions.map(question =>
      question.kind === "choice"
        ? { question_id: question.id, choice_id: choices[question.id] }
        : { question_id: question.id, text: texts[question.id].trim() },
    );
    // The plain-text fallback: the learner's own answers, one per line, for a client that
    // does not read the structured turn.
    const summary = card.questions
      .map((question, index) => {
        const answer =
          question.kind === "choice"
            ? (question.options?.find(option => option.id === choices[question.id])?.text ?? "")
            : texts[question.id].trim();
        return `${index + 1}. ${answer}`;
      })
      .join("\n");
    onSubmit(card.quiz_id, answers, summary);
  }

  return (
    <section
      aria-labelledby={titleId}
      className={cn(
        "min-w-0 space-y-4 rounded-card border border-border bg-card text-sm text-foreground",
        compact ? "p-3" : "p-3 sm:p-4",
      )}
    >
      <h3 id={titleId} className="break-words font-strong text-base">
        {card.title || t("Quiz")}
      </h3>
      <ol className="list-none space-y-4 p-0">
        {card.questions.map((question, index) => {
          const verdict = result?.results.find(item => item.question_id === question.id);
          const name = `${titleId}-${question.id}`;
          return (
            <li key={question.id} className="min-w-0">
              <fieldset disabled={locked} className="min-w-0 space-y-2">
                <legend className="mb-2 break-words font-strong">
                  {index + 1}. {question.prompt}
                </legend>
                {question.kind === "choice" ? (
                  <div className="space-y-1.5">
                    {question.options?.map(option => {
                      const selected = choices[question.id] === option.id;
                      return (
                        <label
                          key={option.id}
                          className={cn(
                            "flex min-h-control-sm min-w-0 items-start gap-2.5 rounded-control border px-3 py-2",
                            selected ? "border-foreground bg-muted" : "border-border",
                            locked ? "cursor-default" : "cursor-pointer",
                          )}
                        >
                          <input
                            type="radio"
                            name={name}
                            value={option.id}
                            checked={selected}
                            onChange={() =>
                              setChoices(previous => ({ ...previous, [question.id]: option.id }))
                            }
                            className="mt-0.5 h-4 w-4 shrink-0 focus-visible:ring-2 focus-visible:ring-ring"
                          />
                          <span className="min-w-0 break-words">{option.text}</span>
                        </label>
                      );
                    })}
                  </div>
                ) : (
                  <textarea
                    rows={3}
                    value={texts[question.id] ?? ""}
                    onChange={event =>
                      setTexts(previous => ({ ...previous, [question.id]: event.target.value }))
                    }
                    aria-label={question.prompt}
                    placeholder={t("Type your answer...")}
                    className="w-full min-w-0 resize-y rounded-control border border-border bg-card px-3 py-2 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
                  />
                )}
              </fieldset>
              {verdict ? (
                <div className="mt-2 min-w-0 space-y-1.5 rounded-control bg-muted p-2.5">
                  <Badge tone={VERDICT_TONE[verdict.verdict]}>{verdictLabel(verdict.verdict, t)}</Badge>
                  {verdict.feedback ? <p className="break-words">{verdict.feedback}</p> : null}
                  {verdict.pointer.quote ? (
                    <blockquote className="break-words border-l-2 border-border pl-2 text-muted-foreground">
                      {verdict.pointer.quote}
                    </blockquote>
                  ) : null}
                  <div className="min-w-0">
                    <Button
                      size="sm"
                      variant="secondary"
                      href={`/learn/courses/${encodeURIComponent(enrollmentId)}/lessons/${encodeURIComponent(verdict.pointer.lesson_id)}`}
                    >
                      {t("Review in the lesson")}
                    </Button>
                  </div>
                </div>
              ) : null}
            </li>
          );
        })}
      </ol>
      <footer className="min-w-0 space-y-2">
        {result ? (
          <p className="font-strong">
            {t("Score: {{correct}} of {{total}} correct", {
              correct: result.summary.correct,
              total: result.summary.total,
            })}
          </p>
        ) : null}
        {checking ? (
          <p role="status" className="text-muted-foreground">
            {t("Checking...")}
          </p>
        ) : null}
        {failed ? (
          <p role="alert" className="text-destructive">
            {t("We could not check these answers.")}
          </p>
        ) : null}
        {!locked ? (
          <div
            className={cn(
              "flex min-w-0 flex-col gap-2",
              compact ? "items-stretch" : "sm:flex-row sm:flex-wrap sm:items-center",
            )}
          >
            <Button
              type="button"
              size="sm"
              className={compact ? "w-full" : "w-full sm:w-auto"}
              disabled={!complete || running}
              aria-describedby={complete ? undefined : `${titleId}-hint`}
              onClick={submit}
            >
              {failed ? t("Try again") : t("Submit")}
            </Button>
            {!complete ? (
              <p id={`${titleId}-hint`} className="text-xs text-muted-foreground">
                {t("Answer every question to submit.")}
              </p>
            ) : null}
          </div>
        ) : null}
      </footer>
    </section>
  );
}
