"use client";

import { useState } from "react";
import { useTranslation } from "react-i18next";

import { createUser, type AccountPreset } from "@/lib/admin-api";
import { Button, Dialog } from "@/shared/ui";

export function CreateUserDialog({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: () => Promise<void> | void;
}) {
  const { t } = useTranslation();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [preset, setPreset] = useState<AccountPreset>("standard");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (submitting) return;
    setError("");
    const normalized = username.trim();
    if (!normalized) {
      setError(t("Username is required."));
      return;
    }
    if (password.length < 8) {
      setError(t("Password must be at least 8 characters."));
      return;
    }
    setSubmitting(true);
    try {
      await createUser(normalized, password, preset);
      await onCreated();
      onClose();
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : t("Failed to create user"),
      );
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <Dialog
      open
      title={t("Add user")}
      size="sm"
      busy={submitting}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose} disabled={submitting}>
            {t("Cancel")}
          </Button>
          <Button
            htmlType="submit"
            form="create-user-form"
            loading={submitting}
          >
            {submitting ? t("Creating…") : t("Create")}
          </Button>
        </>
      }
    >
      <form id="create-user-form" onSubmit={submit}>
        <label className="mb-3 block text-xs text-muted-foreground">
          {t("Username (or email)")}
          <input
            type="text"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            disabled={submitting}
            autoComplete="off"
            autoFocus
            data-autofocus
            className="mt-1 w-full rounded-control border border-border bg-transparent px-3 py-2 text-sm text-foreground outline-none focus:border-ring"
          />
        </label>

        <label className="mb-4 block text-xs text-muted-foreground">
          {t("Password (≥ 8 chars)")}
          <input
            type="password"
            value={password}
            onChange={(event) => setPassword(event.target.value)}
            disabled={submitting}
            autoComplete="new-password"
            className="mt-1 w-full rounded-control border border-border bg-transparent px-3 py-2 text-sm text-foreground outline-none focus:border-ring"
          />
        </label>

        <fieldset className="mb-4">
          <legend className="mb-1.5 block text-xs text-muted-foreground">
            {t("Account preset")}
          </legend>
          <div
            className="grid grid-cols-3 gap-1 rounded-control bg-muted/50 p-1"
            role="group"
            aria-label={t("Account preset")}
          >
            {(["standard", "learner", "custom"] as const).map((value) => (
              <button
                key={value}
                type="button"
                disabled={submitting}
                aria-pressed={preset === value}
                onClick={() => setPreset(value)}
                className={`rounded-control px-2 py-1.5 text-xs font-label transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
                  preset === value
                    ? "bg-card text-foreground shadow-card"
                    : "text-muted-foreground hover:text-foreground"
                }`}
              >
                {t(
                  value === "learner"
                    ? "Learner"
                    : value === "custom"
                      ? "Custom"
                      : "Standard",
                )}
              </button>
            ))}
          </div>
          <p className="mt-1.5 text-size-micro leading-relaxed text-muted-foreground">
            {preset === "learner"
              ? t(
                  "Chat and Immersive Reading only, with uploads and tools disabled until assigned.",
                )
              : preset === "custom"
                ? t(
                    "Create an ordinary account, then customize its assignments.",
                  )
                : t(
                    "Create an ordinary account with the default workspace behavior.",
                  )}
          </p>
        </fieldset>

        {error && <p className="text-xs text-destructive">{error}</p>}
      </form>
    </Dialog>
  );
}
