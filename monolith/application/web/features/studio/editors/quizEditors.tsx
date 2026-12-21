"use client";

import { useSyncedState } from "../useSyncedState";
import { useTranslation } from "react-i18next";
import { Check, Circle, Plus, Trash2 } from "lucide-react";
import type { AuthorBlock } from "@/shared/contracts/platform";
import blocks from "@/shared/blocks/blocks.module.css";
import { InlineField, InlineIconButton, InlineSurface } from "./inline";
import styles from "./inline.module.css";
import { useBlockCommit } from "./textEditors";

function newId(): string {
  return crypto.randomUUID();
}

function useQuizData<T extends AuthorBlock["data"]>(
  block: { id: string; data: T },
  validate: (data: T) => boolean,
) {
  const commit = useBlockCommit(block as unknown as AuthorBlock);
  const [data, setData] = useSyncedState<T>(block.data);
  function update(next: T) {
    setData(next);
    if (validate(next)) commit(next as AuthorBlock["data"]);
  }
  return { data, update };
}

function singleValid(data: Extract<AuthorBlock, { type: "quiz.single_choice" }>["data"]): boolean {
  return (
    data.prompt.trim().length > 0 &&
    data.options.length >= 2 &&
    data.options.every(option => option.text.trim().length > 0) &&
    data.options.some(option => option.id === data.answer.option_id)
  );
}

function multipleValid(
  data: Extract<AuthorBlock, { type: "quiz.multiple_choice" }>["data"],
): boolean {
  const selected = data.answer.option_ids;
  return (
    data.prompt.trim().length > 0 &&
    data.options.length >= 2 &&
    data.options.every(option => option.text.trim().length > 0) &&
    selected.length > 0 &&
    selected.every(id => data.options.some(option => option.id === id))
  );
}

function trueFalseValid(data: Extract<AuthorBlock, { type: "quiz.true_false" }>["data"]): boolean {
  return data.prompt.trim().length > 0;
}

function fillBlankValid(data: Extract<AuthorBlock, { type: "quiz.fill_blank" }>["data"]): boolean {
  return (
    data.prompt.trim().length > 0 &&
    data.answer.accepted.length > 0 &&
    data.answer.accepted.every(value => value.trim().length > 0)
  );
}

function AddOptionButton({ onClick, label }: { onClick: () => void; label: string }) {
  return (
    <button type="button" onClick={onClick} className="mt-2 inline-flex items-center gap-1.5">
      <Plus className="h-4 w-4" aria-hidden="true" />
      {label}
    </button>
  );
}

function ExplanationField({
  value,
  onChange,
}: {
  value: string | undefined;
  onChange: (value: string) => void;
}) {
  const { t } = useTranslation();
  return (
    <InlineField
      label={t("Explanation")}
      value={value ?? ""}
      allowEmpty
      multiline
      rows={2}
      placeholder={t("Explanation")}
      onChange={onChange}
      className={styles.meta}
    />
  );
}

export function SingleChoiceEditor({
  block,
}: {
  block: Extract<AuthorBlock, { type: "quiz.single_choice" }>;
}) {
  const { t } = useTranslation();
  const { data, update } = useQuizData(block, singleValid);
  return (
    <InlineSurface>
      <div className={blocks.quiz}>
        <InlineField
          label={t("Question")}
          value={data.prompt}
          multiline
          rows={2}
          scale={styles.prompt}
          onChange={prompt => update({ ...data, prompt })}
        />
        <fieldset className="mt-2">
          <legend className="sr-only">{t("Answer options")}</legend>
          {data.options.map((option, index) => (
            <div className={blocks.option} key={option.id}>
              <button
                type="button"
                aria-label={t("Mark option {{index}} correct", { index: index + 1 })}
                aria-pressed={data.answer.option_id === option.id}
                onClick={() => update({ ...data, answer: { option_id: option.id } })}
                className={styles.icon}
              >
                {data.answer.option_id === option.id ? (
                  <Check className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Circle className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
              <InlineField
                label={t("Option {{index}}", { index: index + 1 })}
                value={option.text}
                onChange={text =>
                  update({
                    ...data,
                    options: data.options.map(item =>
                      item.id === option.id ? { ...item, text } : item,
                    ),
                  })
                }
              />
              <InlineIconButton
                label={t("Remove option {{index}}", { index: index + 1 })}
                danger
                disabled={data.options.length <= 2}
                onClick={() =>
                  update({
                    ...data,
                    options: data.options.filter(item => item.id !== option.id),
                  })
                }
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </InlineIconButton>
            </div>
          ))}
        </fieldset>
        <AddOptionButton
          label={t("Add option")}
          onClick={() =>
            update({ ...data, options: [...data.options, { id: newId(), text: t("New option") }] })
          }
        />
        <ExplanationField
          value={data.explanation}
          onChange={explanation => update({ ...data, explanation })}
        />
      </div>
    </InlineSurface>
  );
}

export function MultipleChoiceEditor({
  block,
}: {
  block: Extract<AuthorBlock, { type: "quiz.multiple_choice" }>;
}) {
  const { t } = useTranslation();
  const { data, update } = useQuizData(block, multipleValid);
  const selected = data.answer.option_ids;
  return (
    <InlineSurface>
      <div className={blocks.quiz}>
        <InlineField
          label={t("Question")}
          value={data.prompt}
          multiline
          rows={2}
          scale={styles.prompt}
          onChange={prompt => update({ ...data, prompt })}
        />
        <fieldset className="mt-2">
          <legend className="sr-only">{t("Answer options")}</legend>
          {data.options.map((option, index) => {
            const correct = selected.includes(option.id);
            return (
              <div className={blocks.option} key={option.id}>
                <button
                  type="button"
                  aria-label={t("Mark option {{index}} correct", { index: index + 1 })}
                  aria-pressed={correct}
                  onClick={() =>
                    update({
                      ...data,
                      answer: {
                        option_ids: correct
                          ? selected.filter(id => id !== option.id)
                          : [...selected, option.id],
                      },
                    })
                  }
                  className={styles.icon}
                >
                  {correct ? (
                    <Check className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Circle className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
                <InlineField
                  label={t("Option {{index}}", { index: index + 1 })}
                  value={option.text}
                  onChange={text =>
                    update({
                      ...data,
                      options: data.options.map(item =>
                        item.id === option.id ? { ...item, text } : item,
                      ),
                    })
                  }
                />
                <InlineIconButton
                  label={t("Remove option {{index}}", { index: index + 1 })}
                  danger
                  disabled={data.options.length <= 2}
                  onClick={() =>
                    update({
                      ...data,
                      options: data.options.filter(item => item.id !== option.id),
                      answer: { option_ids: selected.filter(id => id !== option.id) },
                    })
                  }
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </InlineIconButton>
              </div>
            );
          })}
        </fieldset>
        <AddOptionButton
          label={t("Add option")}
          onClick={() =>
            update({ ...data, options: [...data.options, { id: newId(), text: t("New option") }] })
          }
        />
        <p className={styles.meta}>{t("Select all that apply. Exact-set scoring.")}</p>
        <ExplanationField
          value={data.explanation}
          onChange={explanation => update({ ...data, explanation })}
        />
      </div>
    </InlineSurface>
  );
}

export function TrueFalseEditor({
  block,
}: {
  block: Extract<AuthorBlock, { type: "quiz.true_false" }>;
}) {
  const { t } = useTranslation();
  const { data, update } = useQuizData(block, trueFalseValid);
  return (
    <InlineSurface>
      <div className={blocks.quiz}>
        <InlineField
          label={t("Question")}
          value={data.prompt}
          multiline
          rows={2}
          scale={styles.prompt}
          onChange={prompt => update({ ...data, prompt })}
        />
        <div className="mt-2 flex gap-2" role="group" aria-label={t("Correct answer")}>
          {[true, false].map(choice => (
            <button
              type="button"
              key={String(choice)}
              aria-pressed={data.answer.value === choice}
              onClick={() => update({ ...data, answer: { value: choice } })}
              className={`${blocks.option} flex-1`}
            >
              {choice ? t("True") : t("False")}
            </button>
          ))}
        </div>
        <ExplanationField
          value={data.explanation}
          onChange={explanation => update({ ...data, explanation })}
        />
      </div>
    </InlineSurface>
  );
}

export function FillBlankEditor({
  block,
}: {
  block: Extract<AuthorBlock, { type: "quiz.fill_blank" }>;
}) {
  const { t } = useTranslation();
  const { data, update } = useQuizData(block, fillBlankValid);
  return (
    <InlineSurface>
      <div className={blocks.quiz}>
        <InlineField
          label={t("Question")}
          value={data.prompt}
          multiline
          rows={2}
          scale={styles.prompt}
          onChange={prompt => update({ ...data, prompt })}
        />
        <fieldset className="mt-2">
          <legend className="sr-only">{t("Accepted answers")}</legend>
          {data.answer.accepted.map((value, index) => (
            <div className={styles.optionRow} key={index}>
              <InlineField
                label={t("Accepted answer {{index}}", { index: index + 1 })}
                value={value}
                onChange={next =>
                  update({
                    ...data,
                    answer: {
                      ...data.answer,
                      accepted: data.answer.accepted.map((item, itemIndex) =>
                        itemIndex === index ? next : item,
                      ),
                    },
                  })
                }
              />
              <InlineIconButton
                label={t("Remove answer {{index}}", { index: index + 1 })}
                danger
                disabled={data.answer.accepted.length <= 1}
                onClick={() =>
                  update({
                    ...data,
                    answer: {
                      ...data.answer,
                      accepted: data.answer.accepted.filter(
                        (_, itemIndex) => itemIndex !== index,
                      ),
                    },
                  })
                }
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </InlineIconButton>
            </div>
          ))}
        </fieldset>
        <AddOptionButton
          label={t("Add accepted answer")}
          onClick={() =>
            update({ ...data, answer: { ...data.answer, accepted: [...data.answer.accepted, ""] } })
          }
        />
        <div className={styles.stack}>
          {(
            [
              ["case_sensitive", t("Case sensitive")],
              ["trim", t("Trim spaces")],
              ["collapse_whitespace", t("Collapse repeated spaces")],
            ] as const
          ).map(([key, label]) => (
            <label key={key} className="flex min-h-10 items-center gap-2">
              <input
                type="checkbox"
                checked={data.answer[key]}
                onChange={event =>
                  update({ ...data, answer: { ...data.answer, [key]: event.target.checked } })
                }
              />
              {label}
            </label>
          ))}
        </div>
        <ExplanationField
          value={data.explanation}
          onChange={explanation => update({ ...data, explanation })}
        />
      </div>
    </InlineSurface>
  );
}
