"use client";

import { useSyncedState } from "../useSyncedState";
import { useTranslation } from "react-i18next";
import { Button, Checkbox, Radio } from "@/shared/ui/antd";
import { Plus, Trash2 } from "lucide-react";
import type { AuthorBlock } from "@/features/platform/contracts";
import { TextField } from "./fields";
import { useBlockCommit } from "./textEditors";

function newId(): string {
  return crypto.randomUUID();
}

function useQuizData<T extends AuthorBlock["data"]>(
  block: { data: T },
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

export function SingleChoiceEditor({
  block,
}: {
  block: Extract<AuthorBlock, { type: "quiz.single_choice" }>;
}) {
  const { t } = useTranslation();
  const { data, update } = useQuizData(block, singleValid);
  return (
    <div className="space-y-3">
      <TextField
        label={t("Question")}
        value={data.prompt}
        onChange={prompt => update({ ...data, prompt })}
      />
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t("Answer options")}</legend>
        {data.options.map((option, index) => (
          <div key={option.id} className="flex items-end gap-2">
            <Radio
              checked={data.answer.option_id === option.id}
              onChange={() => update({ ...data, answer: { option_id: option.id } })}
              aria-label={t("Mark option {{index}} correct", { index: index + 1 })}
            />
            <div className="flex-1">
              <TextField
                label={t("Option {{index}}", { index: index + 1 })}
                value={option.text}
                onChange={text =>
                  update(
                    {
                      ...data,
                      options: data.options.map(item =>
                        item.id === option.id ? { ...item, text } : item,
                      ),
                    },
                  )
                }
              />
            </div>
            <Button
              danger
              type="text"
              aria-label={t("Remove option {{index}}", { index: index + 1 })}
              disabled={data.options.length <= 2}
              icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
              onClick={() =>
                update(
                  { ...data, options: data.options.filter(item => item.id !== option.id) },
                )
              }
            />
          </div>
        ))}
        <Button
          size="small"
          icon={<Plus className="h-4 w-4" aria-hidden="true" />}
          onClick={() =>
            update(
              { ...data, options: [...data.options, { id: newId(), text: t("New option") }] },
            )
          }
        >
          {t("Add option")}
        </Button>
      </fieldset>
      <TextField
        label={t("Explanation")}
        value={data.explanation ?? ""}
        allowEmpty
        multiline
        onChange={explanation => update({ ...data, explanation })}
      />
    </div>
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
    <div className="space-y-3">
      <TextField
        label={t("Question")}
        value={data.prompt}
        onChange={prompt => update({ ...data, prompt })}
      />
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t("Answer options")}</legend>
        {data.options.map((option, index) => (
          <div key={option.id} className="flex items-end gap-2">
            <Checkbox
              checked={selected.includes(option.id)}
              aria-label={t("Mark option {{index}} correct", { index: index + 1 })}
              onChange={event =>
                update(
                  {
                    ...data,
                    answer: {
                      option_ids: event.target.checked
                        ? [...selected, option.id]
                        : selected.filter(id => id !== option.id),
                    },
                  },
                )
              }
            />
            <div className="flex-1">
              <TextField
                label={t("Option {{index}}", { index: index + 1 })}
                value={option.text}
                onChange={text =>
                  update(
                    {
                      ...data,
                      options: data.options.map(item =>
                        item.id === option.id ? { ...item, text } : item,
                      ),
                    },
                  )
                }
              />
            </div>
            <Button
              danger
              type="text"
              aria-label={t("Remove option {{index}}", { index: index + 1 })}
              disabled={data.options.length <= 2}
              icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
              onClick={() =>
                update(
                  {
                    ...data,
                    options: data.options.filter(item => item.id !== option.id),
                    answer: { option_ids: selected.filter(id => id !== option.id) },
                  },
                )
              }
            />
          </div>
        ))}
        <Button
          size="small"
          icon={<Plus className="h-4 w-4" aria-hidden="true" />}
          onClick={() =>
            update(
              { ...data, options: [...data.options, { id: newId(), text: t("New option") }] },
            )
          }
        >
          {t("Add option")}
        </Button>
      </fieldset>
      <TextField
        label={t("Explanation")}
        value={data.explanation ?? ""}
        allowEmpty
        multiline
        onChange={explanation => update({ ...data, explanation })}
      />
    </div>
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
    <div className="space-y-3">
      <TextField
        label={t("Question")}
        value={data.prompt}
        onChange={prompt => update({ ...data, prompt })}
      />
      <fieldset>
        <legend className="text-sm font-medium">{t("Correct answer")}</legend>
        <Radio.Group
          value={data.answer.value ? "true" : "false"}
          onChange={event =>
            update({ ...data, answer: { value: event.target.value === "true" } })
          }
        >
          <Radio value="true">{t("True")}</Radio>
          <Radio value="false">{t("False")}</Radio>
        </Radio.Group>
      </fieldset>
      <TextField
        label={t("Explanation")}
        value={data.explanation ?? ""}
        allowEmpty
        multiline
        onChange={explanation => update({ ...data, explanation })}
      />
    </div>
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
    <div className="space-y-3">
      <TextField
        label={t("Question")}
        value={data.prompt}
        onChange={prompt => update({ ...data, prompt })}
      />
      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">{t("Accepted answers")}</legend>
        {data.answer.accepted.map((value, index) => (
          <div key={index} className="flex items-end gap-2">
            <div className="flex-1">
              <TextField
                label={t("Accepted answer {{index}}", { index: index + 1 })}
                value={value}
                onChange={next =>
                  update(
                    {
                      ...data,
                      answer: {
                        ...data.answer,
                        accepted: data.answer.accepted.map((item, itemIndex) =>
                          itemIndex === index ? next : item,
                        ),
                      },
                    },
                  )
                }
              />
            </div>
            <Button
              danger
              type="text"
              aria-label={t("Remove answer {{index}}", { index: index + 1 })}
              disabled={data.answer.accepted.length <= 1}
              icon={<Trash2 className="h-4 w-4" aria-hidden="true" />}
              onClick={() =>
                update(
                  {
                    ...data,
                    answer: {
                      ...data.answer,
                      accepted: data.answer.accepted.filter((_, itemIndex) => itemIndex !== index),
                    },
                  },
                )
              }
            />
          </div>
        ))}
        <Button
          size="small"
          icon={<Plus className="h-4 w-4" aria-hidden="true" />}
          onClick={() =>
            update(
              { ...data, answer: { ...data.answer, accepted: [...data.answer.accepted, ""] } },
            )
          }
        >
          {t("Add accepted answer")}
        </Button>
      </fieldset>
      <div className="space-y-2">
        <Checkbox
          checked={data.answer.case_sensitive}
          onChange={event =>
            update(
              { ...data, answer: { ...data.answer, case_sensitive: event.target.checked } },
            )
          }
        >
          {t("Case sensitive")}
        </Checkbox>
        <Checkbox
          checked={data.answer.trim}
          onChange={event =>
            update({ ...data, answer: { ...data.answer, trim: event.target.checked } })
          }
        >
          {t("Trim spaces")}
        </Checkbox>
        <Checkbox
          checked={data.answer.collapse_whitespace}
          onChange={event =>
            update(
              {
                ...data,
                answer: { ...data.answer, collapse_whitespace: event.target.checked },
              },
            )
          }
        >
          {t("Collapse repeated spaces")}
        </Checkbox>
      </div>
      <TextField
        label={t("Explanation")}
        value={data.explanation ?? ""}
        allowEmpty
        multiline
        onChange={explanation => update({ ...data, explanation })}
      />
    </div>
  );
}
