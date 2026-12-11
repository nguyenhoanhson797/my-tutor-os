"use client";

import { useState } from "react";
import { ChevronLeft, KeyRound, Trash2 } from "lucide-react";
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
  type ProviderProfile,
  type ProviderProfileInput,
  type ProviderProfileModelInput,
} from "@/lib/agent-settings";
import { PlatformApiError } from "@/shared/api/platform";
import ProfileModelsEditor from "./ProfileModelsEditor";
import { profileReadiness } from "./RailCards";

export function ProviderProfileDetail({
  profile,
  active,
  activeModel,
  canEdit,
  onSaveInfo,
  onSaveKey,
  onSaveModels,
  onDelete,
  onUse,
  onUseProvider,
  onBack,
}: {
  profile: ProviderProfile;
  active: boolean;
  activeModel: string | null;
  canEdit: boolean;
  onSaveInfo: (input: ProviderProfileInput) => Promise<ProviderProfile>;
  onSaveKey: (apiKey: string) => Promise<ProviderProfile>;
  onSaveModels: (models: ProviderProfileModelInput[]) => Promise<ProviderProfile>;
  onDelete: () => Promise<void>;
  onUse: (model: string | null) => Promise<void>;
  onUseProvider: () => Promise<void>;
  /** Shown only under the narrow layout, where the list and the detail are separate screens. */
  onBack?: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(profile.name);
  const [baseUrl, setBaseUrl] = useState(profile.base_url ?? "");
  const [keyInput, setKeyInput] = useState("");
  const [choiceModel, setChoiceModel] = useState(activeModel ?? profile.models[0]?.model_id ?? "");
  const [infoBusy, setInfoBusy] = useState(false);
  const [keyBusy, setKeyBusy] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [tutorBusy, setTutorBusy] = useState(false);
  const [infoError, setInfoError] = useState<string | null>(null);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [tutorError, setTutorError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  // The parent remounts this editor when the selected profile changes (it
  // keys by profile id). A save returns the stored profile, and each handler
  // below applies that answer to the fields it owns, so no effect is needed.
  const busy = infoBusy || keyBusy || deleteBusy || tutorBusy;
  const readiness = profileReadiness(profile);
  // A saved default can name a model that was since removed from the list. The
  // select and the save both fall back to the first listed model, never a
  // stale id the picker no longer shows.
  const choiceValue = profile.models.some((model) => model.model_id === choiceModel)
    ? choiceModel
    : (profile.models[0]?.model_id ?? "");
  const modelLabel =
    profile.models.find((model) => model.model_id === choiceValue)?.display_name ??
    (choiceValue || null);

  function resetFields() {
    setName(profile.name);
    setBaseUrl(profile.base_url ?? "");
    setKeyInput("");
    setInfoError(null);
    setKeyError(null);
    setNote(null);
  }

  async function saveInfo() {
    setInfoBusy(true);
    setInfoError(null);
    setNote(null);
    try {
      const updated = await onSaveInfo({
        name: name.trim(),
        base_url: baseUrl.trim() || null,
      });
      setName(updated.name);
      setBaseUrl(updated.base_url ?? "");
      setNote(t("Provider details saved."));
    } catch (error) {
      const fields = agentFieldErrors(error);
      if (fields.name === "name_taken") {
        setInfoError(t("A provider with this name already exists."));
      } else if (fields.name === "too_long") {
        setInfoError(t("The name is too long. Keep it under 80 characters."));
      } else if (fields.base_url) {
        setInfoError(t("Enter a public https:// endpoint."));
      } else {
        setInfoError(agentErrorMessage(error));
      }
    } finally {
      setInfoBusy(false);
    }
  }

  async function saveKey() {
    const key = keyInput.trim();
    if (!key) return;
    setKeyBusy(true);
    setKeyError(null);
    setNote(null);
    try {
      const updated = await onSaveKey(key);
      setKeyInput("");
      setNote(
        updated.key_last4
          ? t("Key saved. Only its last four characters are shown.")
          : t("Key saved."),
      );
    } catch (error) {
      // A refused key is not kept in the field: the owner re-enters it, never retries a stale copy.
      setKeyInput("");
      const fields = agentFieldErrors(error);
      if (fields.api_key === "too_short") {
        setKeyError(t("The key is too short to identify."));
      } else if (fields.api_key === "required") {
        setKeyError(t("Enter a key before saving."));
      } else {
        setKeyError(agentErrorMessage(error));
      }
    } finally {
      setKeyBusy(false);
    }
  }

  async function applyForTutor() {
    setTutorBusy(true);
    setTutorError(null);
    setNote(null);
    try {
      await onUse(choiceValue || null);
      setNote(t("This provider is now the tutor's backend."));
    } catch (error) {
      setTutorError(agentErrorMessage(error));
    } finally {
      setTutorBusy(false);
    }
  }

  async function applyApiProvider() {
    setTutorBusy(true);
    setTutorError(null);
    setNote(null);
    try {
      await onUseProvider();
      setNote(t("The API provider is the tutor's backend again."));
    } catch (error) {
      setTutorError(agentErrorMessage(error));
    } finally {
      setTutorBusy(false);
    }
  }

  async function removeProfile() {
    setDeleteBusy(true);
    setDeleteError(null);
    setNote(null);
    try {
      await onDelete();
    } catch (error) {
      if (
        error instanceof PlatformApiError &&
        (error.details as { fields?: Record<string, string> } | undefined)?.fields?.profile ===
          "in_use_by_tutor"
      ) {
        setDeleteError(
          t("The tutor backend uses this profile. Change the tutor's provider first."),
        );
      } else {
        setDeleteError(agentErrorMessage(error));
      }
    } finally {
      setDeleteBusy(false);
    }
  }

  return (
    <div data-profile-detail={profile.id} className="min-w-0">
      {onBack ? (
        <Button size="sm" variant="ghost" onClick={onBack} className="mb-3 -ml-2">
          <ChevronLeft aria-hidden className="size-4" />
          {t("Back")}
        </Button>
      ) : null}
      <header className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-size-lg font-strong text-foreground">{profile.name}</h1>
          <p className="mt-1 text-size-compact text-muted-foreground">
            {active ? t("Used by your tutor") : t("One of your own provider profiles.")}
          </p>
        </div>
        {canEdit ? (
          <Button size="sm" variant="ghost" onClick={resetFields} disabled={busy}>
            {t("Reset")}
          </Button>
        ) : null}
      </header>

      {note ? (
        <InlineAlert tone="success" appearance="plain" role="status" className="mb-4">
          {note}
        </InlineAlert>
      ) : null}

      <SettingSection title={t("Status")} description={t("Whether the chat may use this provider.")}>
        <div className="grid gap-2 py-5">
          <p className="text-size-sm font-label text-foreground">
            {readiness === "ready"
              ? t("Ready")
              : readiness === "disabled"
                ? t("Disabled")
                : readiness === "no_key"
                  ? t("Key missing")
                  : t("No models yet")}
          </p>
          <p className="text-size-compact text-muted-foreground">
            {readiness === "ready"
              ? t("Key saved. The chat can use this provider.")
              : readiness === "disabled"
                ? t("Switched off. Its models and key stay saved; the chat does not use it.")
                : readiness === "no_key"
                  ? t("Key missing. Save a key before the chat can use this provider.")
                  : t("Add a model before the chat can use this provider.")}
          </p>
        </div>
      </SettingSection>
      <SettingSection
        title={t("API key")}
        description={t("The key is write-only. Only its last four characters are shown.")}
      >
        <div className="grid gap-4 py-5">
          <div className={`${subPanelClass} flex items-center gap-2 p-3`}>
            <KeyRound aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <p className="text-size-sm font-label text-foreground">
              {profile.has_key
                ? t("Key saved ····{{last4}}", { last4: profile.key_last4 ?? "----" })
                : t("No key saved yet")}
            </p>
          </div>
          <Field label={profile.has_key ? t("Replace the key") : t("API key")} error={keyError ?? undefined}>
            <input
              className={inputClass}
              type="password"
              value={keyInput}
              onChange={(event) => {
                setKeyInput(event.target.value);
                setKeyError(null);
                setNote(null);
              }}
              readOnly={!canEdit}
              disabled={keyBusy}
              maxLength={4000}
              autoComplete="new-password"
              spellCheck={false}
            />
          </Field>
          <div>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => void saveKey()}
              loading={keyBusy}
              disabled={!canEdit || !keyInput.trim() || busy}
            >
              {profile.has_key ? t("Replace key") : t("Save key")}
            </Button>
          </div>

          <details>
            <summary className="cursor-pointer text-size-compact text-muted-foreground">
              {t("Advanced")}
            </summary>
            <div className="mt-4 grid gap-4">
              <Field
                label={t("Name")}
                error={infoError ?? undefined}
                hint={canEdit ? t("Shown on this profile's card in the rail.") : undefined}
              >
                <input
                  className={inputClass}
                  value={name}
                  onChange={(event) => {
                    setName(event.target.value);
                    setInfoError(null);
                    setNote(null);
                  }}
                  readOnly={!canEdit}
                  disabled={infoBusy}
                  maxLength={80}
                  autoComplete="off"
                />
              </Field>
              <Field
                label={t("Base URL")}
                hint={t("Leave empty to use the provider's default endpoint.")}
              >
                <input
                  className={inputClass}
                  type="url"
                  inputMode="url"
                  value={baseUrl}
                  onChange={(event) => {
                    setBaseUrl(event.target.value);
                    setInfoError(null);
                    setNote(null);
                  }}
                  readOnly={!canEdit}
                  disabled={infoBusy}
                  maxLength={500}
                  placeholder={t("https://api.example.com/v1")}
                  autoComplete="off"
                />
              </Field>
              <div>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => void saveInfo()}
                  loading={infoBusy}
                  disabled={!canEdit || !name.trim() || busy}
                >
                  {t("Save provider details")}
                </Button>
              </div>
            </div>
          </details>
        </div>
      </SettingSection>

      <div>
        <ProfileModelsEditor
          profile={profile}
          canEdit={canEdit}
          onSaveModels={onSaveModels}
          onSaved={() => setNote(t("Models saved."))}
        />
      </div>

      <SettingSection
        title={t("Tutor choice")}
        description={
          modelLabel
            ? t("Tutor uses {{name}} · {{model}}", { name: profile.name, model: modelLabel })
            : t("Pick the model the tutor starts from. The picker offers every model above.")
        }
       >
        <div className="grid gap-4 py-5">
          <Field
            label={t("Model for tutoring")}
            hint={
              profile.models.length === 0
                ? t("Add a model first.")
                : t("The stored choice is a default; each turn can use another listed model.")
            }
          >
            <select
              className={selectClass}
              value={choiceValue}
              onChange={(event) => setChoiceModel(event.target.value)}
              disabled={!canEdit || tutorBusy || profile.models.length === 0}
            >
              {profile.models.length === 0 ? (
                <option value="">{t("No models yet")}</option>
              ) : (
                profile.models.map((model) => (
                  <option key={model.model_id} value={model.model_id}>
                    {model.display_name || model.model_id}
                    {model.hidden ? ` · ${t("Hidden")}` : ""}
                  </option>
                ))
              )}
            </select>
          </Field>
          {tutorError ? (
            <InlineAlert tone="danger" appearance="plain">
              {tutorError}
            </InlineAlert>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            {canEdit ? (
              <Button
                size="sm"
                onClick={() => void applyForTutor()}
                loading={tutorBusy}
                disabled={busy || profile.models.length === 0}
              >
                {t("Use for tutoring")}
              </Button>
            ) : null}
            {active ? (
              <Button
                size="sm"
                variant="secondary"
                onClick={() => void applyApiProvider()}
                disabled={busy}
              >
                {t("Use the API provider instead")}
              </Button>
            ) : null}
          </div>
        </div>
      </SettingSection>

      <SettingSection
        title={t("Delete this provider")}
        description={t("Its models and saved key go with it. This cannot be undone.")}
       >
        <div className="grid gap-3 py-5">
          {deleteError ? (
            <InlineAlert tone="danger" appearance="plain">
              {deleteError}
            </InlineAlert>
          ) : null}
          <div>
            <Button
              size="sm"
              variant="danger"
              onClick={() => void removeProfile()}
              loading={deleteBusy}
              disabled={!canEdit || busy}
            >
              <Trash2 aria-hidden className="size-4" />
              {t("Delete provider")}
            </Button>
          </div>
        </div>
      </SettingSection>
    </div>
  );
}

export default ProviderProfileDetail;
