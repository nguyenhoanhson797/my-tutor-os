"use client";

import { useRef, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Button, cn, Inline, Stack, Text } from "@/shared/ui";
import { Input, Radio } from "@/shared/ui/antd";

import { homeChipClass } from "../chip";
import { TUTOR_LEADS, type TutorLead } from "../memory/types";
import { weekdayName, type StepAnswer } from "./facts";
import {
  leadLabel,
  MAX_ANSWER,
  PACE_MINUTES,
  STYLE_CHOICES,
  styleChipLabel,
  type Step,
  type StyleChoice,
} from "./steps";

function Chip({
  pressed,
  onClick,
  label,
  children,
}: {
  pressed: boolean;
  onClick: () => void;
  /** An accessible name longer than the visible text, such as "Monday" for "Mon". */
  label?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      aria-label={label}
      onClick={onClick}
      className={cn(
        homeChipClass,
        pressed && "border-primary bg-primary text-primary-foreground hover:bg-primary",
      )}
    >
      {children}
    </button>
  );
}

function toggle<T>(items: T[], item: T): T[] {
  return items.includes(item) ? items.filter(value => value !== item) : [...items, item];
}

/**
 * The controls for one question, with the answer button and "Skip this question". The answer
 * button waits for `onSubmit`: while it is pending the form is disabled, and a rejection shows
 * its message and keeps the question open. Remount it per step (key by step id) so each question
 * starts empty.
 */
export function StepInput({
  step,
  question,
  saves,
  onSubmit,
  onSkip,
}: {
  step: Step;
  question: string;
  /** True when answering stores a fact: the button then says so, and the click is the consent. */
  saves: boolean;
  onSubmit: (answer: StepAnswer) => Promise<void>;
  onSkip: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // State updates lag a fast second click; the ref closes that gap so an answer is saved once.
  const inFlight = useRef(false);
  const [text, setText] = useState("");
  const [minutes, setMinutes] = useState<number | null>(null);
  const [days, setDays] = useState<number[]>([]);
  const [choices, setChoices] = useState<StyleChoice[]>([]);
  const [level, setLevel] = useState<TutorLead | null>(null);

  let answer: StepAnswer | null = null;
  if (step.kind === "text" && text.trim() && (step.id === "background" || step.id === "goal")) {
    answer = { step: step.id, text: text.trim() };
  } else if (step.kind === "pace" && minutes !== null && days.length > 0) {
    answer = { step: "pace", minutes, weekdays: [...days].sort((a, b) => a - b) };
  } else if (step.kind === "choices" && choices.length > 0) {
    answer = { step: "style", choices };
  } else if (step.kind === "level" && level !== null) {
    answer = { step: "lead", level };
  }

  async function submit() {
    if (!answer || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      await onSubmit(answer);
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message
          ? cause.message
          : t("This request could not be completed."),
      );
      inFlight.current = false;
      setBusy(false);
    }
  }

  return (
    <form
      aria-label={t("Your answer")}
      aria-busy={busy}
      className="rounded-card border border-border bg-card p-card"
      onSubmit={event => {
        event.preventDefault();
        void submit();
      }}
    >
      <fieldset disabled={busy} className="grid min-w-0 gap-3">
        {step.kind === "text" ? (
          <Input.TextArea
            aria-label={question}
            value={text}
            maxLength={MAX_ANSWER}
            showCount
            autoSize={{ minRows: 2, maxRows: 6 }}
            // The attribute stops typing and pasting in a browser; the slice covers any other writer.
            onChange={event => setText(event.target.value.slice(0, MAX_ANSWER))}
          />
        ) : null}

        {step.kind === "pace" ? (
          <Stack gap={3}>
            <div role="group" aria-label={t("Minutes a day")}>
              <Inline gap={2} wrap>
                {PACE_MINUTES.map(option => (
                  <Chip
                    key={option}
                    pressed={minutes === option}
                    onClick={() => setMinutes(option)}
                  >
                    {t("{{minutes}} min", { minutes: option })}
                  </Chip>
                ))}
              </Inline>
            </div>
            <div role="group" aria-label={t("Days of the week")}>
              <Inline gap={2} wrap>
                {[0, 1, 2, 3, 4, 5, 6].map(day => (
                  <Chip
                    key={day}
                    pressed={days.includes(day)}
                    label={weekdayName(day, i18n.language, "long")}
                    onClick={() => setDays(current => toggle(current, day))}
                  >
                    {weekdayName(day, i18n.language)}
                  </Chip>
                ))}
              </Inline>
            </div>
          </Stack>
        ) : null}

        {step.kind === "choices" ? (
          <div role="group" aria-label={question}>
            <Inline gap={2} wrap>
              {STYLE_CHOICES.map(choice => (
                <Chip
                  key={choice}
                  pressed={choices.includes(choice)}
                  onClick={() => setChoices(current => toggle(current, choice))}
                >
                  {styleChipLabel(choice, t)}
                </Chip>
              ))}
            </Inline>
          </div>
        ) : null}

        {step.kind === "level" ? (
          <div role="radiogroup" aria-label={question}>
            <Radio.Group value={level} onChange={event => setLevel(event.target.value as TutorLead)}>
              <Stack gap={2}>
                {TUTOR_LEADS.map(option => (
                  <Radio key={option} value={option}>
                    <Text as="span">{leadLabel(option, t)}</Text>
                  </Radio>
                ))}
              </Stack>
            </Radio.Group>
          </div>
        ) : null}

        <Inline gap={2} wrap>
          <Button type="submit" loading={busy} disabled={!answer || busy}>
            {saves ? t("Save and continue") : t("Continue")}
          </Button>
          <Button variant="secondary" disabled={busy} onClick={onSkip}>
            {t("Skip this question")}
          </Button>
        </Inline>

        {error ? (
          <Text role="alert" size="sm" tone="danger">
            {error}
          </Text>
        ) : null}
      </fieldset>
    </form>
  );
}
