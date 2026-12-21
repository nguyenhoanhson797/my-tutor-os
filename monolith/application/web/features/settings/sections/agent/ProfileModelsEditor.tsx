"use client";

import { useImperativeHandle, useState, type Ref } from "react";
import { ChevronDown, ChevronUp, Plus, Star, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button, Field, InlineAlert } from "@/shared/ui";
import {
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
import { formatCompactTokens } from "@/lib/agent-settings";
import { Toggle } from "../../components/Toggle";

type EditableModel = {
  key: string;
  model_id: string;
  display_name: string;
  context_window: string;
  max_output_tokens: string;
  multimodal: boolean;
  favourite: boolean;
  hidden: boolean;
  reasoning_effort: string;
  extra_params: string;
};

let nextKey = 0;

/** A blank editable row; the id is filled in by the caller. */
function emptyModel(key: string): EditableModel {
  return {
    key,
    model_id: "",
    display_name: "",
    context_window: "",
    max_output_tokens: "",
    multimodal: false,
    favourite: false,
    hidden: false,
    reasoning_effort: "",
    extra_params: "{}",
  };
}

function editableModel(model: ProviderProfile["models"][number]): EditableModel {
  nextKey += 1;
  return {
    key: `model-${nextKey}`,
    model_id: model.model_id,
    display_name: model.display_name ?? "",
    context_window: model.context_window == null ? "" : String(model.context_window),
    max_output_tokens: model.max_output_tokens == null ? "" : String(model.max_output_tokens),
    multimodal: model.multimodal,
    favourite: model.favourite ?? false,
    hidden: model.hidden ?? false,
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

/** The count a row's meta line shows: a valid positive whole number, or nothing. */
function numberOrNull(value: string): number | null {
  const count = optionalCount(value);
  return typeof count === "number" ? count : null;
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

/** What the Connection section can hand the model list: fetched ids to append. */
export type ProfileModelsHandle = { addModels: (ids: string[]) => void };

/**
 * The profile's model list. Each model is one compact row (id and its context
 * and output meta); a row expands for the rest of the fields the server stores.
 * The list is saved as a whole, so a refusal keeps the stored list untouched.
 *
 * The section heading belongs to the caller: this is the body of the compact
 * form's Models section. `defaultModelId` marks the tutor's stored default with
 * a star, and the imperative `addModels` appends ids a connection test fetched
 * without an effect or a remount.
 */
export function ProfileModelsEditor({
  profile,
  canEdit,
  onSaveModels,
  onSaved,
  defaultModelId,
  ref,
}: {
  profile: ProviderProfile;
  canEdit: boolean;
  onSaveModels: (models: ProviderProfileModelInput[]) => Promise<ProviderProfile>;
  onSaved: () => void;
  /** The tutor's stored default model, marked with a star. */
  defaultModelId?: string;
  ref?: Ref<ProfileModelsHandle>;
}) {
  const { t } = useTranslation();
  const [models, setModels] = useState<EditableModel[]>(() => editableModels(profile));
  const [openKey, setOpenKey] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // A fetch from the Connection section lands here through the handle: append
  // the ids the list does not carry yet, keeping every unsaved edit on the rows
  // already open.
  useImperativeHandle(ref, () => ({
    addModels(ids: string[]) {
      setModels((current) => {
        const known = new Set(current.map((model) => model.model_id.trim().toLowerCase()));
        const added = ids
          .filter((id) => id.trim() && !known.has(id.trim().toLowerCase()))
          .map((id) => ({ ...emptyModel(`fetched-${id}`), model_id: id }));
        return added.length ? [...current, ...added] : current;
      });
    },
  }), []);

  function updateModel(key: string, patch: Partial<EditableModel>) {
    setModels((current) =>
      current.map((model) => (model.key === key ? { ...model, ...patch } : model)),
    );
  }

  function addModel() {
    const key = `new-${Date.now()}`;
    setModels((current) => [...current, emptyModel(key)]);
    setOpenKey(key);
  }

  function removeModel(key: string) {
    setModels((current) => current.filter((model) => model.key !== key));
    setOpenKey((current) => (current === key ? null : current));
  }

  function moveModel(key: string, delta: -1 | 1) {
    setModels((current) => {
      const index = current.findIndex((model) => model.key === key);
      const target = index + delta;
      if (index < 0 || target < 0 || target >= current.length) return current;
      const next = [...current];
      [next[index], next[target]] = [next[target], next[index]];
      return next;
    });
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
        favourite: model.favourite,
        hidden: model.hidden,
        reasoning_effort: model.reasoning_effort || null,
        extra_params: extraParams,
      });
    }
    setBusy(true);
    try {
      const updated = await onSaveModels(prepared);
      setModels(editableModels(updated));
      setOpenKey(null);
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
    <div className="grid gap-3">
        {models.length === 0 ? (
          <p className="text-size-compact text-muted-foreground">
            {t("No models yet. Add the ids this provider serves.")}
          </p>
        ) : null}
        {models.map((model, index) => {
          const open = openKey === model.key;
          const isDefault =
            Boolean(defaultModelId) && model.model_id.trim() === defaultModelId;
          const context = formatCompactTokens(numberOrNull(model.context_window));
          const output = formatCompactTokens(numberOrNull(model.max_output_tokens));
          const meta = [
            context && `${context} ${t("context")}`,
            output && `${output} ${t("output")}`,
            model.favourite && t("Favourite"),
            model.hidden && t("Hidden"),
          ]
            .filter(Boolean)
            .join(" · ");
          return (
            <div key={model.key} className={`${subPanelClass} grid gap-3 p-3`}>
              <div className="flex min-w-0 items-center gap-2">
                <span className="min-w-0 flex-1">
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="truncate font-mono text-size-caption text-foreground">
                      {model.model_id || t("New model")}
                    </span>
                    {isDefault ? (
                      <Star
                        role="img"
                        aria-label={t("Default model")}
                        className="size-3.5 shrink-0 fill-current text-brand-text"
                      />
                    ) : null}
                  </span>
                  {meta ? (
                    <span className="block truncate text-size-caption text-muted-foreground">
                      {meta}
                    </span>
                  ) : null}
                </span>
                {canEdit ? (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t("Move up")}
                      onClick={() => moveModel(model.key, -1)}
                      disabled={busy || index === 0}
                    >
                      <ChevronUp aria-hidden className="size-4" />
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      aria-label={t("Move down")}
                      onClick={() => moveModel(model.key, 1)}
                      disabled={busy || index === models.length - 1}
                    >
                      <ChevronDown aria-hidden className="size-4" />
                    </Button>
                  </>
                ) : null}
                <Button
                  size="sm"
                  variant="ghost"
                  aria-expanded={open}
                  onClick={() => setOpenKey(open ? null : model.key)}
                >
                  {open ? t("Done") : t("Edit")}
                </Button>
              </div>

              {open ? (
                <div className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2">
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
                  <Field label={t("Input types")}>
                    <div className="flex h-9 items-center gap-2">
                      <Toggle
                        checked={model.multimodal}
                        disabled={!canEdit || busy}
                        onChange={(next) => updateModel(model.key, { multimodal: next })}
                        label={t("This model accepts images")}
                      />
                      <span className="text-size-caption text-muted-foreground">
                        {model.multimodal ? t("Text and images") : t("Text")}
                      </span>
                    </div>
                  </Field>
                  <Field label={t("Favourite")}>
                    <div className="flex h-9 items-center gap-2">
                      <Toggle
                        checked={model.favourite}
                        disabled={!canEdit || busy}
                        onChange={(next) => updateModel(model.key, { favourite: next })}
                        label={model.favourite ? t("Unfavourite") : t("Favourite")}
                      />
                      <span className="text-size-caption text-muted-foreground">
                        {model.favourite ? t("Favourite") : t("Not favourite")}
                      </span>
                    </div>
                  </Field>
                  <Field label={t("Chat picker")}>
                    <div className="flex h-9 items-center gap-2">
                      <Toggle
                        checked={!model.hidden}
                        disabled={!canEdit || busy}
                        onChange={(next) => updateModel(model.key, { hidden: !next })}
                        label={t("Chat picker")}
                      />
                      <span className="text-size-caption text-muted-foreground">
                        {model.hidden ? t("Hidden") : t("Shown")}
                      </span>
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
                  <details className="sm:col-span-2">
                    <summary className="cursor-pointer text-size-caption text-muted-foreground">
                      {t("Advanced")}
                    </summary>
                    <div className="mt-3">
                      <Field
                        label={t("Extra params")}
                        hint={t("A JSON object sent with the model call. Optional.")}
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
                  </details>
                  {canEdit ? (
                    <div className="sm:col-span-2">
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
              ) : null}
            </div>
          );
        })}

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
  );
}

export default ProfileModelsEditor;
