"use client";

import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button, Field, InlineAlert } from "@/shared/ui";
import {
  SettingSection,
  inputClass,
  selectClass,
  subPanelClass,
} from "@/features/settings/components/shared";
import {
  agentErrorMessage,
  agentFieldErrors,
  PROVIDER_REASONING_EFFORTS,
  type ProviderProfile,
  type ProviderProfileModelInput,
} from "@/lib/agent-settings";
import { Toggle } from "../../components/Toggle";

type EditableModel = {
  key: string;
  model_id: string;
  display_name: string;
  context_window: string;
  max_output_tokens: string;
  multimodal: boolean;
  reasoning_effort: string;
  extra_params: string;
};

let nextKey = 0;

function editableModel(model: ProviderProfile["models"][number]): EditableModel {
  nextKey += 1;
  return {
    key: `model-${nextKey}`,
    model_id: model.model_id,
    display_name: model.display_name ?? "",
    context_window: model.context_window == null ? "" : String(model.context_window),
    max_output_tokens: model.max_output_tokens == null ? "" : String(model.max_output_tokens),
    multimodal: model.multimodal,
    reasoning_effort: model.reasoning_effort ?? "",
    extra_params: JSON.stringify(model.extra_params ?? {}, null, 2),
  };
}

function editableModels(profile: ProviderProfile): EditableModel[] {
  return profile.models.map(editableModel);
}

/** Empty input is null; a positive whole number is itself; anything else is invalid. */
function optionalCount(value: string): number | null | "invalid" {
  const text = value.trim();
  if (!text) return null;
  const number = Number(text);
  if (!Number.isInteger(number) || number <= 0) return "invalid";
  return number;
}

function modelErrorText(
  error: unknown,
  t: (key: string, values?: Record<string, unknown>) => string,
): string {
  const fields = agentFieldErrors(error);
  const reason = fields.models ?? "";
  if (reason === "duplicate_model_id") return t("Each model id must be unique.");
  if (reason === "model_id_required") return t("Every model needs an id.");
  if (reason.includes("must_be_positive") || reason.includes("_invalid")) {
    return t("Context window and max output must be positive whole numbers.");
  }
  if (reason === "unknown_reasoning_effort") {
    return t("Choose a reasoning effort the server understands.");
  }
  if (reason === "extra_params_invalid" || reason === "extra_params_too_long") {
    return t("Extra params must be a JSON object under 4000 characters.");
  }
  if (reason === "display_name_too_long") {
    return t("A display name is too long. Keep it under 200 characters.");
  }
  return agentErrorMessage(error);
}

/**
 * The profile's model list: every advanced field the server stores, plus the
 * add/remove controls. The list is saved as a whole, so a refusal keeps the
 * stored list untouched.
 */
export function ProfileModelsEditor({
  profile,
  canEdit,
  onSaveModels,
  onSaved,
}: {
  profile: ProviderProfile;
  canEdit: boolean;
  onSaveModels: (models: ProviderProfileModelInput[]) => Promise<ProviderProfile>;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const [models, setModels] = useState<EditableModel[]>(() => editableModels(profile));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  function updateModel(key: string, patch: Partial<EditableModel>) {
    setModels((current) =>
      current.map((model) => (model.key === key ? { ...model, ...patch } : model)),
    );
  }

  function addModel() {
    setModels((current) => [
      ...current,
      {
        key: `new-${Date.now()}`,
        model_id: "",
        display_name: "",
        context_window: "",
        max_output_tokens: "",
        multimodal: false,
        reasoning_effort: "",
        extra_params: "{}",
      },
    ]);
  }

  function removeModel(key: string) {
    setModels((current) => current.filter((model) => model.key !== key));
  }

  async function saveModels() {
    setError(null);
    const prepared: ProviderProfileModelInput[] = [];
    const seen = new Set<string>();
    for (const model of models) {
      const modelId = model.model_id.trim();
      if (!modelId) {
        setError(t("Every model needs an id."));
        return;
      }
      if (seen.has(modelId.toLowerCase())) {
        setError(t("Each model id must be unique."));
        return;
      }
      seen.add(modelId.toLowerCase());
      const context = optionalCount(model.context_window);
      const maxOutput = optionalCount(model.max_output_tokens);
      if (context === "invalid" || maxOutput === "invalid") {
        setError(t("Context window and max output must be positive whole numbers."));
        return;
      }
      let extraParams: Record<string, unknown> = {};
      const rawParams = model.extra_params.trim();
      if (rawParams) {
        try {
          const parsed = JSON.parse(rawParams);
          if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
            setError(t("Extra params must be a JSON object under 4000 characters."));
            return;
          }
          extraParams = parsed as Record<string, unknown>;
        } catch {
          setError(t("Extra params must be valid JSON."));
          return;
        }
      }
      prepared.push({
        model_id: modelId,
        display_name: model.display_name.trim() || null,
        context_window: context,
        max_output_tokens: maxOutput,
        multimodal: model.multimodal,
        reasoning_effort: model.reasoning_effort || null,
        extra_params: extraParams,
      });
    }
    setBusy(true);
    try {
      const updated = await onSaveModels(prepared);
      setModels(editableModels(updated));
      onSaved();
    } catch (failure) {
      setError(modelErrorText(failure, t));
    } finally {
      setBusy(false);
    }
  }

  const effortOptions = (
    <>
      <option value="">{t("Provider default")}</option>
      {PROVIDER_REASONING_EFFORTS.map((effort) => (
        <option key={effort} value={effort}>
          {effort}
        </option>
      ))}
    </>
  );

  return (
    <SettingSection
      title={t("Models")}
      description={t(
        "Every model this provider offers. The tutor's picker lists all of them, and the stored one is the default.",
      )}
    >
      <div className="grid gap-4 py-5">
        {models.length === 0 ? (
          <p className="text-size-compact text-muted-foreground">
            {t("No models yet. Add the ids this provider serves.")}
          </p>
        ) : null}
        {models.map((model) => (
          <div key={model.key} className={`${subPanelClass} grid gap-3 p-4`}>
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label={t("Model id")}>
                <input
                  className={inputClass}
                  value={model.model_id}
                  onChange={(event) =>
                    updateModel(model.key, { model_id: event.target.value })
                  }
                  readOnly={!canEdit}
                  disabled={busy}
                  maxLength={200}
                  placeholder={t("e.g. llama3.1:8b")}
                  autoComplete="off"
                  spellCheck={false}
                />
              </Field>
              <Field label={t("Display name")} optionalLabel={t("optional")}>
                <input
                  className={inputClass}
                  value={model.display_name}
                  onChange={(event) =>
                    updateModel(model.key, { display_name: event.target.value })
                  }
                  readOnly={!canEdit}
                  disabled={busy}
                  maxLength={200}
                  autoComplete="off"
                />
              </Field>
              <Field label={t("Context window")} optionalLabel={t("tokens")}>
                <input
                  className={inputClass}
                  type="number"
                  min={1}
                  value={model.context_window}
                  onChange={(event) =>
                    updateModel(model.key, { context_window: event.target.value })
                  }
                  readOnly={!canEdit}
                  disabled={busy}
                />
              </Field>
              <Field label={t("Max output tokens")} optionalLabel={t("tokens")}>
                <input
                  className={inputClass}
                  type="number"
                  min={1}
                  value={model.max_output_tokens}
                  onChange={(event) =>
                    updateModel(model.key, { max_output_tokens: event.target.value })
                  }
                  readOnly={!canEdit}
                  disabled={busy}
                />
              </Field>
              <Field label={t("Multimodal")}>
                <div className="flex h-9 items-center">
                  <Toggle
                    checked={model.multimodal}
                    disabled={!canEdit || busy}
                    onChange={(next) => updateModel(model.key, { multimodal: next })}
                    label={t("This model accepts images")}
                  />
                </div>
              </Field>
              <Field label={t("Reasoning effort")}>
                <select
                  className={selectClass}
                  value={model.reasoning_effort}
                  onChange={(event) =>
                    updateModel(model.key, { reasoning_effort: event.target.value })
                  }
                  disabled={!canEdit || busy}
                >
                  {effortOptions}
                </select>
              </Field>
              <Field
                label={t("Extra params")}
                hint={t("A JSON object sent with the model call. Optional.")}
                className="sm:col-span-2"
              >
                <textarea
                  className={`${inputClass} min-h-24 font-mono text-size-caption`}
                  value={model.extra_params}
                  onChange={(event) =>
                    updateModel(model.key, { extra_params: event.target.value })
                  }
                  readOnly={!canEdit}
                  disabled={busy}
                  spellCheck={false}
                  rows={3}
                />
              </Field>
            </div>
            {canEdit ? (
              <div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => removeModel(model.key)}
                  disabled={busy}
                >
                  <Trash2 aria-hidden className="size-4" />
                  {t("Remove model")}
                </Button>
              </div>
            ) : null}
          </div>
        ))}

        {error ? (
          <InlineAlert tone="danger" appearance="plain">
            {error}
          </InlineAlert>
        ) : null}

        {canEdit ? (
          <div className="flex flex-wrap items-center gap-3">
            <Button size="sm" variant="secondary" onClick={addModel} disabled={busy}>
              <Plus aria-hidden className="size-4" />
              {t("Add model")}
            </Button>
            <Button size="sm" onClick={() => void saveModels()} loading={busy}>
              {t("Save models")}
            </Button>
          </div>
        ) : null}
      </div>
    </SettingSection>
  );
}

export default ProfileModelsEditor;
