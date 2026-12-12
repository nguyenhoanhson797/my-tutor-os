"use client";

import { useMemo } from "react";
import { useTranslation } from "react-i18next";

import { NativeSelect } from "@/shared/ui";
import type { NativeSelectOption } from "@/shared/ui";

import type {
  ChatModelOption,
  ConversationModelChoice,
  SavedTutorBackendKind,
} from "./chatTypes";

const DEFAULT_VALUE = "default";

const EFFORT_LABELS: Record<string, string> = {
  none: "None",
  minimal: "Minimal",
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Maximum",
};

function optionValue(option: ChatModelOption): string {
  return `${option.profile_id}:${option.model_id}`;
}

/**
 * The composer's model control: the conversation's provider and model, and a reasoning effort when
 * the chosen model's provider supports one. It reads "Default (provider · model)" while the
 * conversation follows the saved default, so it never shows a setting the default does not own.
 *
 * When the saved tutor is a CLI backend, that backend answers before the pin is read, so the
 * picker must not imply the pinned provider model answers: a helper line names the CLI tutor
 * as the answering backend instead.
 */
export function ChatModelPicker({
  options,
  defaultOption,
  choice,
  onChange,
  disabled,
  savedTutorBackendKind,
}: {
  /** The models the caller may use, from `GET /agent/models`. */
  options: ChatModelOption[];
  /** The saved default the conversation follows, or `null` when none resolves. */
  defaultOption: ChatModelOption | null;
  choice: ConversationModelChoice | null;
  onChange: (choice: ConversationModelChoice | null) => void;
  disabled?: boolean;
  /** The saved tutor backend kind, or `null`/absent when unknown. */
  savedTutorBackendKind?: SavedTutorBackendKind | null;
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
  // The model the effort applies to: the explicit choice, or the resolved default when on Default.
  const resolved = selected ?? defaultOption;
  const efforts = resolved?.supported_reasoning_efforts ?? [];
  // A hidden model reaches the picker only as the saved default the server kept listed,
  // so its label says so; every other hidden model never arrives here.
  const label = (option: ChatModelOption) =>
    `${option.provider_label || option.provider} · ${option.model_name || option.model}` +
    (option.hidden ? ` · ${t("Hidden")}` : "");

  const items: NativeSelectOption<string>[] = [
    {
      value: DEFAULT_VALUE,
      label: defaultOption
        ? t("Default ({{model}})", { model: label(defaultOption) })
        : t("Platform default"),
    },
    ...options.map(option => ({ value: optionValue(option), label: label(option) })),
  ];

  const effortItems: NativeSelectOption<string>[] = [
    { value: "", label: t("Model default") },
    ...efforts.map(effort => ({ value: effort, label: t(EFFORT_LABELS[effort] ?? effort) })),
  ];

  return (
    <div className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 items-center gap-1.5">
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
        {resolved && efforts.length > 0 ? (
          <NativeSelect
            aria-label={t("Reasoning effort")}
            disabled={disabled}
            value={choice?.reasoning_effort ?? ""}
            options={effortItems}
            onChange={value => {
              // On Default, an effort is an explicit choice of the resolved default model.
              onChange({
                profile_id: resolved.profile_id,
                model_id: resolved.model_id,
                reasoning_effort: value || null,
              });
            }}
            className="max-w-40 text-size-micro"
          />
        ) : null}
      </div>
      {savedTutorBackendKind === "cli" ? (
        <p className="text-micro text-muted-foreground">
          {t(
            "Your saved CLI tutor answers this conversation. The pinned model applies only when your saved tutor is a provider profile.",
          )}
        </p>
      ) : null}
    </div>
  );
}
