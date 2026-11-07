"use client";

import { Button } from "@/shared/ui/antd";
import { useTranslation } from "react-i18next";

import type { AttemptView } from "@/features/learner-home/types";
import { BlockView } from "@/shared/blocks/BlockView";

import { useLesson } from "./useLessonSession";

/**
 * One quiz card, shared by the lesson document and the tutor transcript.
 * The transcript renders the same component in `surface="inline"` with its
 * own stepping UI; the lesson uses the default document surface. Answer and
 * submit always go through the one session store.
 */
export function LessonPractice({
  blockId,
  surface = "pane",
  onAnswered,
  onSubmitted,
}: {
  blockId: string;
  surface?: "pane" | "inline";
  onAnswered?: () => void;
  /** Called with the graded attempt once the server has answered, never when the submit failed. */
  onSubmitted?: (attempt: AttemptView) => void;
}) {
  const { t } = useTranslation();
  const session = useLesson();
  const {
    blocks,
    assetRefs,
    attempts,
    responses,
    practiceState,
    busy,
    data,
    answer,
    submitAttempt,
    rate,
    saveReflection,
  } = session;
  const block = blocks.find(item => item.id === blockId);
  if (!block) return null;
  const attempt = attempts[blockId];
  const maxAttempts = data?.assessment_policy.max_attempts ?? 0;
  const exhausted = !!attempt && attempt.attempt_number >= maxAttempts;

  return (
    <div id={`block-${blockId}`}>
      <BlockView
        block={block}
        mode="learner"
        surface={surface}
        assetRefs={assetRefs}
        response={responses[blockId]}
        practice={practiceState[blockId]}
        practiceDisabled={busy}
        onAnswer={response => answer(blockId, response)}
        onRate={(cardId, confidence) => void rate(blockId, cardId, confidence)}
        onReflection={text => void saveReflection(blockId, text)}
      />
      <div className="mt-3 flex flex-col gap-2">
        {attempt ? (
          <div role="status">
            <p className="text-sm font-medium text-foreground">{attempt.feedback.message}</p>
            {attempt.feedback.explanation ? (
              <p className="mt-1 text-sm text-muted-foreground">{attempt.feedback.explanation}</p>
            ) : null}
            <p className="mt-1 text-xs text-muted-foreground">
              {t("Attempt {{number}} · Score {{score}}/{{max}}", {
                number: attempt.attempt_number,
                score: attempt.score,
                max: attempt.max_score,
              })}
              {attempt.passed ? ` · ${t("Passed")}` : ""}
            </p>
          </div>
        ) : null}
        <Button
          type="primary"
          className="self-start"
          loading={busy}
          disabled={!responses[blockId] || exhausted}
          onClick={() => {
            void submitAttempt(blockId).then(graded => {
              if (graded) onSubmitted?.(graded);
            });
            onAnswered?.();
          }}
          style={{ backgroundColor: "var(--color-brand)", borderColor: "var(--color-brand)" }}
        >
          {exhausted
            ? t("Attempt limit reached")
            : attempt
              ? t("Submit another attempt")
              : t("Submit answer")}
        </Button>
      </div>
    </div>
  );
}
