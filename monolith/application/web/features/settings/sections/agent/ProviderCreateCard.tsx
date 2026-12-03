"use client";

import { useState } from "react";
import { Plus } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Button, Field } from "@/shared/ui";
import { inputClass } from "@/features/settings/components/shared";
import { workspaceCardClass } from "@/features/settings/components/WorkspaceShell";
import {
  agentErrorMessage,
  agentFieldErrors,
  type ProviderProfile,
  type ProviderProfileInput,
} from "@/lib/agent-settings";

/**
 * The rail's first card and the only way a provider is created: the form is
 * always in place, so adding another provider never hides behind a disclosure.
 * A successful create clears the fields and selects the new profile.
 */
export function ProviderCreateCard({
  canEdit,
  onCreate,
}: {
  canEdit: boolean;
  onCreate: (input: ProviderProfileInput) => Promise<ProviderProfile>;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function create() {
    setBusy(true);
    setError(null);
    try {
      await onCreate({ name: name.trim(), base_url: baseUrl.trim() || null });
      setName("");
      setBaseUrl("");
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
    <li data-create-provider="true">
      <form
        className={`${workspaceCardClass(false)} grid cursor-default gap-3`}
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (canEdit) void create();
        }}
      >
        <p className="flex items-center gap-2 text-size-sm font-label text-foreground">
          <span
            aria-hidden
            className="flex size-7 shrink-0 items-center justify-center rounded-control bg-surface-muted"
          >
            <Plus size={16} />
          </span>
          {t("Add a provider")}
        </p>
        <Field label={t("Name")}>
          <input
            className={inputClass}
            value={name}
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
            }}
            maxLength={80}
            autoComplete="off"
            disabled={busy || !canEdit}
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
            disabled={busy || !canEdit}
          />
        </Field>
        {error ? (
          <p role="alert" className="text-size-caption text-[color:var(--color-danger)]">
            {error}
          </p>
        ) : null}
        <div>
          <Button
            type="submit"
            size="sm"
            loading={busy}
            disabled={!canEdit || !name.trim()}
          >
            {t("Create provider")}
          </Button>
        </div>
      </form>
    </li>
  );
}

export default ProviderCreateCard;
