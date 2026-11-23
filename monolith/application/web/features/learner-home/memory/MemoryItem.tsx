"use client";

import { useId, useState } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Badge, Button, IconButton, Inline, Stack, Text } from "@/shared/ui";
import { Input } from "@/shared/ui/antd";

import type { MemorySource } from "./types";

const MAX_TEXT = 2000;
const LABEL_CHARS = 40;

export interface MemoryItemProps {
  text: string;
  source: MemorySource;
  /** A line saying what a noticed item rests on. Omitted when there is nothing to cite. */
  evidence?: string | null;
  /** A short heading, such as the course a note is about. */
  title?: string;
  onSave: (text: string) => Promise<void>;
  onDelete: () => Promise<void>;
}

type Mode = "view" | "edit" | "confirm";

function shortLabel(text: string): string {
  return text.length > LABEL_CHARS ? `${text.slice(0, LABEL_CHARS)}…` : text;
}

/**
 * One thing the agent knows. It says whose words they are ("You said" or
 * "Noticed"), what a noticed item rests on, and lets the learner correct or
 * remove it. A failed request keeps the item on screen and says so.
 */
export function MemoryItem({ text, source, evidence, title, onSave, onDelete }: MemoryItemProps) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>("view");
  const [draft, setDraft] = useState(text);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const fieldId = useId();

  function fail(cause: unknown) {
    setError(
      cause instanceof Error && cause.message ? cause.message : t("This request could not be completed."),
    );
  }

  async function save() {
    const next = draft.trim();
    if (!next || busy) return;
    setBusy(true);
    setError("");
    try {
      await onSave(next);
    } catch (cause) {
      fail(cause);
      setBusy(false);
      return;
    }
    setMode("view");
    setBusy(false);
  }

  async function remove() {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await onDelete();
    } catch (cause) {
      fail(cause);
      setBusy(false);
    }
  }

  function startEdit() {
    setDraft(text);
    setError("");
    setMode("edit");
  }

  const label = shortLabel(text);

  return (
    <li className="rounded-card border border-border bg-card px-4 py-3">
      <Stack gap={2}>
        <Inline gap={2} wrap>
          <Badge tone={source === "user" ? "info" : "violet"}>
            {source === "user" ? t("You said") : t("Noticed")}
          </Badge>
          {title ? (
            <Text as="span" size="xs" tone="muted" weight="semibold">
              {title}
            </Text>
          ) : null}
        </Inline>

        {mode === "edit" ? (
          <Stack gap={2}>
            <label htmlFor={fieldId} className="sr-only">
              {t("Edit: {{text}}", { text: label })}
            </label>
            <Input.TextArea
              id={fieldId}
              value={draft}
              maxLength={MAX_TEXT}
              autoSize={{ minRows: 2, maxRows: 8 }}
              onChange={event => setDraft(event.target.value)}
            />
            {source === "noticed" ? (
              <Text size="xs" tone="muted">
                {t("Saving your change makes this something you said.")}
              </Text>
            ) : null}
            <Inline gap={2}>
              <Button
                size="sm"
                loading={busy}
                disabled={!draft.trim() || draft.trim() === text}
                onClick={() => void save()}
              >
                {t("Save")}
              </Button>
              <Button
                size="sm"
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  setMode("view");
                  setError("");
                }}
              >
                {t("Cancel")}
              </Button>
            </Inline>
          </Stack>
        ) : (
          <Inline gap={3} align="start" justify="between">
            <Stack gap={1} className="min-w-0">
              <Text className="whitespace-pre-wrap break-words">{text}</Text>
              {evidence ? (
                <Text size="xs" tone="muted">
                  {evidence}
                </Text>
              ) : null}
            </Stack>
            {mode === "view" ? (
              <Inline gap={1} className="shrink-0">
                <IconButton
                  size="sm"
                  label={t("Edit: {{text}}", { text: label })}
                  icon={<Pencil size={16} aria-hidden="true" />}
                  onClick={startEdit}
                />
                <IconButton
                  size="sm"
                  label={t("Delete: {{text}}", { text: label })}
                  icon={<Trash2 size={16} aria-hidden="true" />}
                  onClick={() => {
                    setError("");
                    setMode("confirm");
                  }}
                />
              </Inline>
            ) : null}
          </Inline>
        )}

        {mode === "confirm" ? (
          <Inline gap={2} wrap>
            <Text size="sm" tone="muted">
              {t("Delete this for good?")}
            </Text>
            <Button size="sm" variant="danger" loading={busy} onClick={() => void remove()}>
              {t("Yes, delete")}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setMode("view");
                setError("");
              }}
            >
              {t("Keep it")}
            </Button>
          </Inline>
        ) : null}

        {error ? (
          <Text role="alert" size="sm" tone="danger">
            {error}
          </Text>
        ) : null}
      </Stack>
    </li>
  );
}
