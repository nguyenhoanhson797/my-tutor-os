"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ComponentProps } from "react";
import { useTranslation } from "react-i18next";

import { Button, Inline, Stack, Text } from "@/shared/ui";
import { Bubble } from "@/shared/ui/x";

import { bubbleRoles } from "../bubbleRoles";
import { createFact } from "../memory/api";
import type { MemoryFactView, PaceInput, TutorLead } from "../memory/types";
import { saveContentStyle } from "./contentStyle";
import { answerText, factFor, type FactDraft, type StepAnswer } from "./facts";
import { FactCard } from "./FactCard";
import { questionFor, stepsFor, type StepId } from "./steps";
import { StepInput } from "./StepInput";

type BubbleItems = NonNullable<ComponentProps<typeof Bubble.List>["items"]>;

interface Entry {
  step: StepId;
  /** Null when the learner skipped the question. */
  answer: StepAnswer | null;
  fact: FactDraft | null;
  /** The fact stored with the answer; null when skipped or when personalization is off. */
  stored: MemoryFactView | null;
}

export interface OnboardingFlowProps {
  /** Whether answers about the learner may be stored. Off: only pace and the lead level. */
  personalization: boolean;
  /** Focus moves into the flow when the learner opened it from the starter card. */
  autoFocus?: boolean;
  onFinish: (input: { pace?: PaceInput; tutor_lead?: TutorLead }) => Promise<void>;
  onSkip: () => Promise<void>;
}

/**
 * The first-visit conversation: one question at a time, each answer a learner bubble, then a
 * "Got it" card. With personalization on, pressing "Save and continue" is the consent: the fact is
 * stored then, and a failed save keeps the question open. It makes no model call and reads no agent
 * status, so it behaves the same offline. Finish saves the pace and lead level.
 */
export function OnboardingFlow({
  personalization,
  autoFocus = false,
  onFinish,
  onSkip,
}: OnboardingFlowProps) {
  const { t, i18n } = useTranslation();
  const steps = stepsFor(personalization);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [closing, setClosing] = useState<"" | "finish" | "skip">("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const rootRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (autoFocus) rootRef.current?.focus();
  }, [autoFocus]);

  const current = steps[entries.length] ?? null;
  const lead = entries.find(entry => entry.answer?.step === "lead")?.answer;
  const leadLevel = lead?.step === "lead" ? lead.level : undefined;
  const paced = entries.find(entry => entry.answer?.step === "pace")?.answer;
  const pace: PaceInput | undefined =
    paced?.step === "pace" ? { minutes: paced.minutes, weekdays: paced.weekdays } : undefined;

  /** Stores the fact first: if that fails the error reaches the question and nothing is recorded. */
  async function record(answer: StepAnswer) {
    if (!current) return;
    setError("");
    const fact = factFor(current.id, answer, t, i18n.language);
    // Leaving setup mid-save would let the fact land after the learner skipped out.
    setSaving(true);
    try {
      if (answer.step === "content_style") {
        await saveContentStyle(answer.style, answer.note);
      }
      const stored =
        fact && personalization ? await createFact({ category: fact.category, text: fact.text }) : null;
      setEntries(list => [...list, { step: current.id, answer, fact, stored }]);
    } finally {
      setSaving(false);
    }
  }

  function skip() {
    if (!current) return;
    setError("");
    setEntries(list => [...list, { step: current.id, answer: null, fact: null, stored: null }]);
  }

  async function run(kind: "finish" | "skip", action: () => Promise<void>) {
    if (closing) return;
    setClosing(kind);
    setError("");
    try {
      await action();
    } catch (cause) {
      setError(
        cause instanceof Error && cause.message
          ? cause.message
          : t("This request could not be completed."),
      );
      setClosing("");
    }
  }

  const items: BubbleItems = [
    {
      key: "intro",
      role: "ai",
      content: t(
        "Hi! I'm your learning agent. A few quick questions help me tailor your lessons. I only save what you tell me to save.",
      ),
    },
  ];
  if (!personalization) {
    items.push({
      key: "personalization-off",
      role: "ai",
      content: t(
        "Personalization is off, so I won't store your background or goals. I'll still ask about your pace and how much your tutor leads.",
      ),
    });
  }
  for (const entry of entries) {
    items.push({ key: `q-${entry.step}`, role: "ai", content: questionFor(entry.step, t) });
    items.push({
      key: `a-${entry.step}`,
      role: "user",
      content: entry.answer ? answerText(entry.answer, t, i18n.language) : t("Skipped"),
    });
    if (entry.fact) {
      items.push({
        key: `fact-${entry.step}`,
        role: "cards",
        content: <FactCard draft={entry.fact} stored={entry.stored} />,
      });
    }
  }
  if (current) {
    items.push({ key: `q-${current.id}`, role: "ai", content: questionFor(current.id, t) });
  } else {
    items.push({
      key: "end",
      role: "ai",
      content: (
        <span>
          {t("That's everything. You can see and change all of this under “What your agent knows”.")}{" "}
          <Link href="/account/memory" className="font-strong text-brand-text underline">
            {t("What your agent knows")}
          </Link>
        </span>
      ),
    });
  }

  return (
    <section
      ref={rootRef}
      tabIndex={-1}
      aria-label={t("Getting to know you")}
      className="flex flex-col gap-4 focus:outline-none"
    >
      <Bubble.List role={bubbleRoles} items={items} />

      {current ? (
        <StepInput
          key={current.id}
          step={current}
          question={questionFor(current.id, t)}
          saves={personalization && current.id !== "lead"}
          onSubmit={record}
          onSkip={skip}
        />
      ) : (
        <Inline gap={2} wrap>
          <Button
            loading={closing === "finish"}
            disabled={closing !== ""}
            onClick={() =>
              void run("finish", () =>
                onFinish({
                  ...(pace ? { pace } : {}),
                  ...(leadLevel ? { tutor_lead: leadLevel } : {}),
                }),
              )
            }
          >
            {t("Finish")}
          </Button>
        </Inline>
      )}

      {error ? (
        <Text role="alert" size="sm" tone="danger">
          {error}
        </Text>
      ) : null}

      <Stack gap={1} align="start">
        <Button
          variant="ghost"
          size="sm"
          loading={closing === "skip"}
          disabled={closing !== "" || saving}
          onClick={() => void run("skip", onSkip)}
        >
          {t("Skip setup")}
        </Button>
      </Stack>
    </section>
  );
}
