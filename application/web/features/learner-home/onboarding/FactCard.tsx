"use client";

import { useId, useRef, useState } from "react";
import { Check, Pencil } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Badge, Button, Inline, Stack, Text } from "@/shared/ui";
import { Input } from "@/shared/ui/antd";

import { correctFact, createFact } from "../memory/api";
import type { MemoryFactView } from "../memory/types";
import type { FactDraft } from "./facts";

const MAX_FACT = 2000;

export interface FactCardProps {
  draft: FactDraft;
  /** False when personalization is off: confirming records the answer but stores no fact. */
  storeFact: boolean;
  onConfirmed: () => void;
}

/**
 * "Got it: <fact>" with a check and Edit. Nothing is stored until the learner confirms, and a
 * confirmed fact is posted once. Editing before the check changes the text that is stored;
 * editing after it corrects the stored fact.
 */
export function FactCard({ draft, storeFact, onConfirmed }: FactCardProps) {
  const { t } = useTranslation();
  const [text, setText] = useState(draft.text);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState(draft.text);
  const [confirmed, setConfirmed] = useState(false);
  const [stored, setStored] = useState<MemoryFactView | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // State updates lag a fast second click; the ref closes that gap so a fact is posted once.
  const inFlight = useRef(false);
  const fieldId = useId();

  function failure(cause: unknown) {
    return cause instanceof Error && cause.message
      ? cause.message
      : t("This request could not be completed.");
  }

  async function confirm() {
    if (inFlight.current || confirmed) return;
    inFlight.current = true;
    setBusy(true);
    setError("");
    try {
      if (storeFact) setStored(await createFact({ category: draft.category, text }));
    } catch (cause) {
      setError(failure(cause));
      inFlight.current = false;
      setBusy(false);
      return;
    }
    setConfirmed(true);
    setBusy(false);
    inFlight.current = false;
    onConfirmed();
  }

  async function saveEdit() {
    const next = editText.trim();
    if (!next || inFlight.current) return;
    if (stored) {
      inFlight.current = true;
      setBusy(true);
      setError("");
      try {
        setStored(await correctFact(stored, next));
      } catch (cause) {
        setError(failure(cause));
        inFlight.current = false;
        setBusy(false);
        return;
      }
      inFlight.current = false;
      setBusy(false);
    }
    setText(next);
    setEditing(false);
  }

  return (
    <Stack gap={2} role="group" aria-label={t("Got it: {{fact}}", { fact: text })}>
      {editing ? (
        <Stack gap={2}>
          <label htmlFor={fieldId} className="sr-only">
            {t("Edit this fact")}
          </label>
          <Input.TextArea
            id={fieldId}
            value={editText}
            maxLength={MAX_FACT}
            autoSize={{ minRows: 2, maxRows: 6 }}
            onChange={event => setEditText(event.target.value)}
          />
          <Inline gap={2}>
            <Button
              size="sm"
              loading={busy}
              disabled={!editText.trim()}
              onClick={() => void saveEdit()}
            >
              {t("Save")}
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              onClick={() => {
                setEditText(text);
                setError("");
                setEditing(false);
              }}
            >
              {t("Cancel")}
            </Button>
          </Inline>
        </Stack>
      ) : (
        <>
          <Text className="whitespace-pre-wrap break-words">
            {t("Got it: {{fact}}", { fact: text })}
          </Text>
          <Inline gap={2} wrap>
            {confirmed ? (
              <Badge tone="success" icon={<Check size={12} aria-hidden="true" />}>
                {t("Confirmed")}
              </Badge>
            ) : (
              <Button
                size="sm"
                loading={busy}
                icon={<Check size={16} aria-hidden="true" />}
                onClick={() => void confirm()}
              >
                {t("Confirm")}
              </Button>
            )}
            <Button
              size="sm"
              variant="secondary"
              disabled={busy}
              icon={<Pencil size={16} aria-hidden="true" />}
              onClick={() => {
                setEditText(text);
                setError("");
                setEditing(true);
              }}
            >
              {t("Edit")}
            </Button>
          </Inline>
        </>
      )}
      {error ? (
        <Text role="alert" size="sm" tone="danger">
          {error}
        </Text>
      ) : null}
    </Stack>
  );
}
