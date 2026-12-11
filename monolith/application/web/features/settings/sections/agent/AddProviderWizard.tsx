"use client";

import { useMemo, useState } from "react";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button, Dialog, Field, SearchInput, Tooltip } from "@/shared/ui";
import { inputClass } from "@/features/settings/components/shared";
import { workspaceCardClass } from "@/features/settings/components/WorkspaceShell";
import {
  agentErrorMessage,
  agentFieldErrors,
  type ProviderProfile,
  type ProviderProfileInput,
} from "@/lib/agent-settings";

type Kind = "known" | "custom";
type Step = 0 | 1 | 2;

/** The provider types a person can pick. A saved profile stores no provider type yet, so only the custom endpoint is selectable. */
const KINDS: { id: Kind; labelKey: string; hintKey: string }[] = [
  {
    id: "known",
    labelKey: "Known provider",
    hintKey: "A provider from the directory. Its name fills in for you.",
  },
  {
    id: "custom",
    labelKey: "Custom endpoint",
    hintKey: "Any OpenAI- or Anthropic-compatible endpoint. Give it a name and its base URL.",
  },
];

/**
 * The Add provider flow in three steps: Provider (a grid of the provider types, with a search),
 * Identity (the name), and Config (the base URL, then Add instance). A profile has no provider
 * type yet, so a known provider is shown but disabled with its reason on hover.
 */
export function AddProviderWizard({
  open,
  canEdit,
  onClose,
  onCreate,
}: {
  open: boolean;
  canEdit: boolean;
  onClose: () => void;
  onCreate: (input: ProviderProfileInput) => Promise<ProviderProfile>;
}) {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>(0);
  const [kind, setKind] = useState<Kind>("custom");
  const [query, setQuery] = useState("");
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const permissionReason = canEdit
    ? null
    : t("You do not have permission to change this setting.");
  const knownReason =
    permissionReason ?? t("A saved provider has no provider type yet. Use a custom endpoint.");

  const kinds = useMemo(
    () =>
      KINDS.filter((item) => {
        const needle = query.trim().toLowerCase();
        return !needle || t(item.labelKey).toLowerCase().includes(needle);
      }),
    [query, t],
  );

  function reset() {
    setStep(0);
    setKind("custom");
    setQuery("");
    setName("");
    setBaseUrl("");
    setError(null);
  }

  function close() {
    if (busy) return;
    reset();
    onClose();
  }

  async function create() {
    setBusy(true);
    setError(null);
    try {
      await onCreate({ name: name.trim(), base_url: baseUrl.trim() || null });
      reset();
      onClose();
    } catch (failure) {
      const fields = agentFieldErrors(failure);
      if (fields.name === "name_taken") {
        setError(t("A provider with this name already exists."));
        setStep(1);
      } else if (fields.name === "too_long") {
        setError(t("The name is too long. Keep it under 80 characters."));
        setStep(1);
      } else if (fields.base_url) {
        setError(t("Enter a public https:// endpoint."));
        setStep(2);
      } else {
        setError(agentErrorMessage(failure));
      }
    } finally {
      setBusy(false);
    }
  }

  const stepLabel = t("Step {{step}} of {{total}}", { step: step + 1, total: 3 });
  const stepName = [t("Provider"), t("Identity"), t("Config")][step];
  const canNext = step === 0 ? kind === "custom" : step === 1 ? Boolean(name.trim()) : true;

  return (
    <Dialog
      open={open}
      onClose={close}
      busy={busy}
      size="md"
      title={
        <span className="flex items-center gap-2.5">
          <span
            aria-hidden
            className="flex size-8 shrink-0 items-center justify-center rounded-control bg-violet-surface text-violet-foreground"
          >
            <Plus size={16} />
          </span>
          {t("Add provider")}
        </span>
      }
      description={t("Connect your own provider to use with myTutorOS")}
      footer={
        <>
          {step > 0 ? (
            <Button size="sm" variant="secondary" onClick={() => setStep((s) => (s - 1) as Step)} disabled={busy}>
              {t("Back")}
            </Button>
          ) : (
            <Button size="sm" variant="secondary" onClick={close} disabled={busy}>
              {t("Cancel")}
            </Button>
          )}
          {step < 2 ? (
            <Button
              size="sm"
              onClick={() => setStep((s) => (s + 1) as Step)}
              disabled={!canNext || permissionReason !== null}
            >
              {t("Next")}
            </Button>
          ) : (
            <Button
              size="sm"
              onClick={() => void create()}
              loading={busy}
              disabled={permissionReason !== null || !name.trim()}
            >
              {t("Add instance")}
            </Button>
          )}
        </>
      }
    >
      <div className="grid gap-4">
        <p className="text-size-caption text-muted-foreground">
          {stepLabel} · {stepName}
        </p>

        {step === 0 ? (
          <>
            <SearchInput
              value={query}
              onChange={setQuery}
              label={t("Search providers")}
            />
            <div role="group" aria-label={t("Add provider")} className="grid gap-2 sm:grid-cols-2">
              {kinds.map((item) => {
                const disabled = item.id === "known";
                const card = (
                  <button
                    key={item.id}
                    type="button"
                    disabled={disabled || permissionReason !== null}
                    aria-pressed={kind === item.id}
                    onClick={() => setKind(item.id)}
                    className={`${workspaceCardClass(kind === item.id)} grid w-full gap-0.5 px-3 py-2.5 text-left disabled:cursor-not-allowed disabled:opacity-50`}
                  >
                    <span className="text-size-sm font-label text-foreground">{t(item.labelKey)}</span>
                    <span className="text-size-caption text-muted-foreground">{t(item.hintKey)}</span>
                  </button>
                );
                return disabled ? (
                  <Tooltip key={item.id} label={knownReason}>
                    {card}
                  </Tooltip>
                ) : (
                  card
                );
              })}
              {kinds.length === 0 ? (
                <p className="text-size-compact text-muted-foreground sm:col-span-2">
                  {t("No providers match")}
                </p>
              ) : null}
            </div>
          </>
        ) : null}

        {step === 1 ? (
          <Field
            label={t("Name")}
            hint={t("A friendly name to identify this provider")}
            error={error ?? undefined}
          >
            <input
              className={inputClass}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setError(null);
              }}
              maxLength={80}
              autoComplete="off"
              disabled={busy}
            />
          </Field>
        ) : null}

        {step === 2 ? (
          <Field
            label={t("Base URL")}
            optionalLabel={t("optional")}
            hint={t("Leave empty to use the provider's default endpoint.")}
            error={error ?? undefined}
          >
            <input
              className={inputClass}
              type="url"
              inputMode="url"
              value={baseUrl}
              onChange={(event) => {
                setBaseUrl(event.target.value);
                setError(null);
              }}
              maxLength={500}
              placeholder={t("https://api.example.com/v1")}
              autoComplete="off"
              disabled={busy}
            />
          </Field>
        ) : null}
      </div>
    </Dialog>
  );
}

export default AddProviderWizard;
