"use client";

import { useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  ChevronLeft,
  CircleSlash,
  KeyRound,
  Lock,
  Server,
  Trash2,
  TriangleAlert,
} from "lucide-react";
import { useTranslation } from "react-i18next";

import { Badge, Button, Field, InlineAlert } from "@/shared/ui";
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
import {
  ProfileEnableToggle,
  ProfileStatusPill,
  customProviderModelLabel,
  profileReadiness,
  profileReadinessLabel,
} from "./RailCards";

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
  onToggleEnabled,
  toggleBusy = false,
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
  /** The header enable switch: the same handler the rail row switch calls. */
  onToggleEnabled?: (enabled: boolean) => void;
  toggleBusy?: boolean;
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
  // The banner and the checklist read only the stored profile: Enabled is its
  // switch, Configured is a saved key plus at least one model. Nothing here
  // claims the provider answered a live check.
  const configured = profile.has_key && profile.models.length > 0;
  const bannerTitle = profileReadinessLabel(readiness, t);
  const bannerText =
    readiness === "ready"
      ? t("Key saved. The chat can use this provider.")
      : readiness === "disabled"
        ? t("Switched off. Its models and key stay saved; the chat does not use it.")
        : readiness === "no_key"
          ? t("Key missing. Save a key before the chat can use this provider.")
          : t("Add a model before the chat can use this provider.");
  const BannerIcon =
    readiness === "ready"
      ? CheckCircle2
      : readiness === "disabled"
        ? CircleSlash
        : readiness === "no_key"
          ? TriangleAlert
          : AlertCircle;
  const bannerClass =
    readiness === "ready"
      ? "border-success/20 bg-success-surface text-success-foreground"
      : readiness === "disabled"
        ? "border-border bg-muted text-foreground"
        : "border-warning/20 bg-warning-surface text-warning-foreground";
  const configuredText = configured
    ? profile.models.length === 1
      ? t("1 model")
      : t("{{count}} models", { count: profile.models.length })
    : !profile.has_key
      ? t("No key saved yet")
      : t("No models yet");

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
        <Button size="sm" variant="ghost" onClick={onBack} className="mb-3 -ml-2 xl:hidden">
          <ChevronLeft aria-hidden className="size-4" />
          {t("Back")}
        </Button>
      ) : null}
      <header className="mb-5 flex flex-wrap items-start gap-3">
        <span
          aria-hidden
          className="flex size-12 shrink-0 items-center justify-center rounded-card bg-surface-muted [&_svg]:size-6"
        >
          <Server size={24} aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h1 className="min-w-0 max-w-full truncate text-size-lg font-strong text-foreground">
              {profile.name}
            </h1>
            {active ? (
              <span className="shrink-0 rounded-control bg-surface-muted px-1.5 py-0.5 text-size-caption text-foreground">
                {t("Tutor")}
              </span>
            ) : null}
          </div>
          <p className="mt-1 text-size-compact text-muted-foreground">
            {customProviderModelLabel(profile.models.length, t)}
          </p>
          <div className="mt-2">
            <ProfileStatusPill profile={profile} />
          </div>
        </div>
        <div className="flex shrink-0 flex-col items-end gap-1.5">
          {onToggleEnabled ? (
            <ProfileEnableToggle
              checked={profile.enabled}
              disabled={!canEdit || toggleBusy || busy}
              onChange={onToggleEnabled}
              label={t("Enable {{provider}}", { provider: profile.name })}
            />
          ) : null}
          {canEdit ? (
            <Button size="sm" variant="ghost" onClick={resetFields} disabled={busy}>
              {t("Reset")}
            </Button>
          ) : null}
        </div>
      </header>

      {note ? (
        <InlineAlert tone="success" appearance="plain" role="status" className="mb-4">
          {note}
        </InlineAlert>
      ) : null}

      <div className={`mb-5 flex items-start gap-3 rounded-card border px-4 py-3 ${bannerClass}`}>
        <BannerIcon aria-hidden className="mt-0.5 size-4 shrink-0" />
        <div className="min-w-0">
          <p className="text-size-sm font-label">{bannerTitle}</p>
          <p className="mt-0.5 text-size-compact">{bannerText}</p>
        </div>
      </div>

      <SettingSection title={t("Status")} description={t("Whether the chat may use this provider.")}>
        <ul className="grid gap-2.5 py-5">
          <li className="flex items-center gap-2.5">
            {profile.enabled ? (
              <CheckCircle2 aria-hidden className="size-4 shrink-0 text-success" />
            ) : (
              <AlertCircle aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            )}
            <span className="min-w-0 flex-1 text-size-sm font-label text-foreground">
              {t("Enabled")}
            </span>
            <span className="text-size-sm text-muted-foreground">
              {profile.enabled ? t("On") : t("Off")}
            </span>
          </li>
          <li className="flex items-center gap-2.5">
            {configured ? (
              <CheckCircle2 aria-hidden className="size-4 shrink-0 text-success" />
            ) : (
              <TriangleAlert aria-hidden className="size-4 shrink-0 text-warning" />
            )}
            <span className="min-w-0 flex-1 text-size-sm font-label text-foreground">
              {t("Configured")}
            </span>
            <span className="text-size-sm text-muted-foreground">{configuredText}</span>
          </li>
        </ul>
      </SettingSection>
      <SettingSection title={t("API key")}>
        <div className="grid gap-4 py-5">
          <p className="flex items-start gap-2 text-size-compact text-muted-foreground">
            <Lock aria-hidden className="mt-0.5 size-4 shrink-0" />
            {t("The key is write-only. Only its last four characters are shown.")}
          </p>
          <div className={`${subPanelClass} flex flex-wrap items-center gap-2 p-3`}>
            <KeyRound aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <p className="text-size-sm font-label text-foreground">
              {profile.has_key
                ? t("Key saved ····{{last4}}", { last4: profile.key_last4 ?? "----" })
                : t("No key saved yet")}
            </p>
            {profile.has_key ? (
              <Badge
                tone="success"
                icon={<CheckCircle2 aria-hidden className="size-3.5" />}
                className="ml-auto"
              >
                {t("Saved")}
              </Badge>
            ) : null}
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
