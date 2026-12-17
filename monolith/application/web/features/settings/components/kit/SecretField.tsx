"use client";

import { useState, type ReactNode } from "react";
import { Eye, EyeOff, KeyRound } from "lucide-react";
import { useTranslation } from "react-i18next";

import { inputClass, subPanelClass } from "@/features/settings/components/shared";
import { Button, Field } from "@/shared/ui";

/**
 * Write-only secret (BYOK key) field, following the AgentKeyCard criteria:
 * the value is masked while typing (`type="password"`), unmounted-masked
 * after a save (only the last four characters are shown, so a reload,
 * screenshot or view-source cannot reveal it), and cleared by the parent on
 * refusal — this component never renders the value as text and never puts
 * it in an error or log line. The parent owns saving: on success it clears
 * `value` and passes `last4`; on refusal it clears `value` and passes a
 * (secret-free) `error`.
 */
export function SecretField({
  label,
  hint,
  error,
  value,
  onChange,
  last4 = null,
  disabled = false,
}: {
  /** Accessible name; defaults to "API key". */
  label?: string;
  hint?: ReactNode;
  error?: ReactNode;
  value: string;
  onChange: (next: string) => void;
  /** Last four characters of the saved secret; shown masked once saved. */
  last4?: string | null;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const [reveal, setReveal] = useState(false);
  const [replacing, setReplacing] = useState(false);

  // Typing a new secret ends any replace gesture: when the parent then
  // saves (value cleared, last4 set) the masked display derives straight
  // from props. A refusal also empties the value but brings no last4, so
  // the (now empty) input stays mounted for a retry.
  const handleChange = (next: string) => {
    if (next) setReplacing(false);
    onChange(next);
  };

  const saved = !replacing && Boolean(last4) && value === "";
  const fieldLabel = label ?? t("API key");

  if (saved) {
    return (
      <div className="grid gap-3">
        <div className="flex min-w-0 items-center gap-2">
          <KeyRound aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
          <p className="text-size-sm font-label text-foreground">{fieldLabel}</p>
        </div>
        <div
          className={`flex flex-wrap items-center justify-between gap-3 px-4 py-3 ${subPanelClass}`}
        >
          <div className="min-w-0">
            <p className="font-mono text-size-compact tracking-wider text-foreground">
              {`•••• •••• •••• ${last4}`}
            </p>
            <p className="mt-1 text-size-micro text-muted-foreground">
              {t("Key saved")}
            </p>
          </div>
          <Button
            type="button"
            variant="secondary"
            size="sm"
            disabled={disabled}
            onClick={() => {
              setReplacing(true);
              onChange("");
            }}
          >
            {t("Replace key")}
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="grid gap-3">
      <Field
        label={fieldLabel}
        hint={
          hint ??
          t(
            "Stored encrypted and write-only: only the last four characters are ever shown.",
          )
        }
        error={error}
      >
        <input
          className={inputClass}
          type={reveal ? "text" : "password"}
          value={value}
          onChange={(event) => handleChange(event.target.value)}
          autoComplete="new-password"
          autoCapitalize="off"
          autoCorrect="off"
          spellCheck={false}
          disabled={disabled}
        />
      </Field>
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={disabled}
          onClick={() => setReveal((current) => !current)}
          aria-pressed={reveal}
          icon={
            reveal ? (
              <EyeOff aria-hidden className="h-3.5 w-3.5" />
            ) : (
              <Eye aria-hidden className="h-3.5 w-3.5" />
            )
          }
        >
          {reveal ? t("Hide key") : t("Show key")}
        </Button>
      </div>
    </div>
  );
}
