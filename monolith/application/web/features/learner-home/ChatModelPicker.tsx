"use client";

import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import type { LLMOption } from "@/lib/llm-options";
import { NativeSelect } from "@/shared/ui";
import type { NativeSelectOption } from "@/shared/ui";

import type { ConversationModelChoice } from "./chatTypes";
const DEFAULT_VALUE = "default";

function optionValue(option: LLMOption): string {
  return `${option.profile_id}:${option.model_id}`;
}

/**
 * The composer's model control: the conversation's provider and model, and a reasoning effort when
 * the chosen model's provider supports one. It reads "Default (provider · model)" while the
 * conversation follows the saved default, so it never shows a setting the default does not own.
 */
export function ChatModelPicker({
  options,
  defaultOption,
  choice,
  onChange,
  disabled,
}: {
  /** The models the caller may use, from `listLLMOptions`. */
  options: LLMOption[];
  /** The saved default the conversation follows, or `null` when none resolves. */
  defaultOption: LLMOption | null;
  choice: ConversationModelChoice | null;
  onChange: (choice: ConversationModelChoice | null) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const selected = useMemo(
    () =>
      choice
        ? options.find(
            option =>
              option.profile_id === choice.profile_id && option.model_id === choice.model_id,
          ) ?? null
        : null,
    [choice, options],
  );
  const label = (option: LLMOption) =>
    `${option.provider_label || option.provider} · ${option.model_name || option.model}`;

  const items: NativeSelectOption<string>[] = [
    {
      value: DEFAULT_VALUE,
      label: defaultOption
        ? t("Default ({{model}})", { model: label(defaultOption) })
        : t("Default"),
    },
    ...options.map(option => ({ value: optionValue(option), label: label(option) })),
  ];

  return (
    <NativeSelect
      aria-label={t("Model for this conversation")}
      disabled={disabled}
      value={selected ? optionValue(selected) : DEFAULT_VALUE}
      options={items}
      onChange={value => {
        if (value === DEFAULT_VALUE) {
          onChange(null);
          return;
        }
        const next = options.find(option => optionValue(option) === value);
        if (!next) return;
        onChange({
          profile_id: next.profile_id,
          model_id: next.model_id,
          reasoning_effort: null,
        });
      }}
      className="max-w-72 text-size-micro"
    />
  );
}
