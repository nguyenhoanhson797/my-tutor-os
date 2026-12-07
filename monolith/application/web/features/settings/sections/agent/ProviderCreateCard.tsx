"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button, Dialog, Field, Tooltip } from "@/shared/ui";
import { inputClass } from "@/features/settings/components/shared";
import { workspaceCardClass } from "@/features/settings/components/WorkspaceShell";
import {
  agentErrorMessage,
  agentFieldErrors,
  type ProviderProfile,
  type ProviderProfileInput,
} from "@/lib/agent-settings";

type Mode = "known" | "custom";

/**
 * The one way to add a provider: a single row at the end of the list that opens
 * a sheet. The sheet has two modes, each with one line of purpose. A saved
 * provider stores a name, an endpoint and a key but no provider type, so the
 * known-provider mode cannot work yet: it is disabled with its reason on hover.
 */
export function ProviderCreateCard({
  canEdit,
  onCreate,
}: {
  canEdit: boolean;
  onCreate: (input: ProviderProfileInput) => Promise<ProviderProfile>;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const permissionReason = canEdit
    ? null
    : t("You do not have permission to change this setting.");
  const knownReason =
    permissionReason ?? t("A saved provider has no provider type yet. Use a custom endpoint.");
  const customDisabled = permissionReason !== null;

  function reset() {
    setName("");
    setBaseUrl("");
    setError(null);
  }

  function close() {
    if (busy) return;
    setOpen(false);
    reset();
  }

  async function create() {
    setBusy(true);
    setError(null);
    try {
      await onCreate({ name: name.trim(), base_url: baseUrl.trim() || null });
      setOpen(false);
      reset();
    } catch (failure) {
      const fields = agentFieldErrors(failure);
      if (fields.name === "name_taken") {
        setError(t("A provider with this name already exists."));
      } else if (fields.name === "too_long") {
        setError(t("The name is too long. Keep it under 80 characters."));
      } else if (fields.base_url) {
        setError(t("Enter a public https:// endpoint."));
      } else {
        setError(agentErrorMessage(failure));
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <li data-create-provider="true">
        <Tooltip label={permissionReason ?? t("Add provider")} suppressed={permissionReason === null}>
          <button
            type="button"
            disabled={permissionReason !== null}
            onClick={() => setOpen(true)}
            className="flex w-full items-center gap-2.5 rounded-card border border-dashed border-border px-3 py-2.5 text-left text-size-sm font-label text-foreground outline-none transition-colors hover:border-foreground/30 focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
          >
            <span
              aria-hidden
              className="flex size-7 shrink-0 items-center justify-center rounded-control bg-surface-muted"
            >
              <Plus size={16} />
            </span>
            {t("Add provider")}
          </button>
        </Tooltip>
      </li>

      <Dialog
        open={open}
        onClose={close}
        busy={busy}
        size="md"
        title={t("Add provider")}
        footer={
          <>
            <Button size="sm" variant="secondary" onClick={close} disabled={busy}>
              {t("Cancel")}
            </Button>
            <Button
              size="sm"
              onClick={() => void create()}
              loading={busy}
              disabled={customDisabled || !name.trim()}
            >
              {t("Create provider")}
            </Button>
          </>
        }
      >
        <div className="grid gap-4">
          <div role="group" aria-label={t("Add provider")} className="grid gap-2 sm:grid-cols-2">
            <Tooltip label={knownReason}>
              <button
                type="button"
                disabled
                aria-pressed={false}
                className={`${workspaceCardClass(false)} grid w-full cursor-not-allowed gap-0.5 px-3 py-2.5 text-left opacity-50`}
              >
                <span className="text-size-sm font-label text-foreground">{t("Known provider")}</span>
                <span className="text-size-caption text-muted-foreground">
                  {t("A provider from the directory. Its name fills in for you.")}
                </span>
              </button>
            </Tooltip>
            <button
              type="button"
              aria-pressed="true"
              className={`${workspaceCardClass(true)} grid gap-0.5 px-3 py-2.5 text-left`}
            >
              <span className="text-size-sm font-label text-foreground">{t("Custom endpoint")}</span>
              <span className="text-size-caption text-muted-foreground">
                {t("Any OpenAI- or Anthropic-compatible endpoint. Give it a name and its base URL.")}
              </span>
            </button>
          </div>

          <Field label={t("Name")} error={error ?? undefined}>
            <input
              className={inputClass}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setError(null);
              }}
              maxLength={80}
              autoComplete="off"
              disabled={busy || customDisabled}
            />
          </Field>

          <Field
            label={t("Base URL")}
            optionalLabel={t("optional")}
            hint={t("Leave empty to use the provider's default endpoint.")}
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
              disabled={busy || customDisabled}
            />
          </Field>
        </div>
      </Dialog>
    </>
  );
}

export default ProviderCreateCard;
