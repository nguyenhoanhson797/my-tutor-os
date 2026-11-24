"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "./Button";

/** The question payload an `ask_user` event carries. */
export interface QuestionCardData {
  text: string;
  /** Short answers offered as buttons; empty is a free-text question. */
  options: string[];
}

/**
 * An `ask_user` question. The agent's turn ends with the question, so an option
 * or a typed answer is sent as the next turn's message. Once the learner has
 * answered the card is disabled, so a stale card cannot send a second answer.
 */
export function QuestionCard({
  question,
  onAnswer,
  disabled = false,
}: {
  question: QuestionCardData;
  onAnswer: (answer: string) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const [draft, setDraft] = useState("");

  function answer(value: string) {
    const text = value.trim();
    if (!text || disabled) return;
    setDraft("");
    onAnswer(text);
  }

  return (
    <div className="space-y-2" role="group" aria-label={t("Your answer")}>
      <p className="whitespace-pre-wrap">{question.text}</p>
      {question.options.length ? (
        <div className="flex flex-wrap gap-1.5">
          {question.options.map(option => (
            <Button
              key={option}
              variant="soft"
              size="sm"
              disabled={disabled}
              onClick={() => answer(option)}
            >
              {option}
            </Button>
          ))}
        </div>
      ) : null}
      <form
        className="flex gap-1.5"
        onSubmit={event => {
          event.preventDefault();
          answer(draft);
        }}
      >
        <input
          type="text"
          value={draft}
          disabled={disabled}
          onChange={event => setDraft(event.target.value)}
          aria-label={t("Your answer")}
          placeholder={t("Type your answer...")}
          className="min-h-control-sm w-full flex-1 rounded-control border border-border bg-card px-3 py-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
        />
        <Button type="submit" size="sm" disabled={disabled || !draft.trim()}>
          {t("Send")}
        </Button>
      </form>
    </div>
  );
}
