"use client";

import { useId, useRef, useState } from "react";
import { Check, Pencil } from "lucide-react";
import { useTranslation } from "react-i18next";

import { Badge, Button, Inline, Stack, Text } from "@/shared/ui";
import { Input } from "@/shared/ui/antd";

import { correctFact } from "../memory/api";
import type { MemoryFactView } from "../memory/types";
import type { FactDraft } from "./facts";

const MAX_FACT = 2000;

export interface FactCardProps {
  draft: FactDraft;
  /** The fact stored when the learner answered; null when personalization is off and nothing is stored. */
  stored: MemoryFactView | null;
}

/**
 * "Got it: <fact>" for an answer that is already saved, with Edit. Saving happened when the
 * learner pressed "Save and continue", so there is nothing left to confirm here. Editing
 * corrects the stored fact in place; it never posts a second one. With nothing stored
 * (personalization off) the card only acknowledges the answer: no badge, no Edit.
 */
export function FactCard({ draft, stored: initialStored }: FactCardProps) {
  const { t } = useTranslation();
  const [text, setText] = useState(draft.text);
  const [editing, setEditing] = useState(false);
  const [editText, setEditText] = useState(draft.text);
  const [stored, setStored] = useState<MemoryFactView | null>(initialStored);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  // State updates lag a fast second click; the ref closes that gap so a correction is sent once.
  const inFlight = useRef(false);
  const fieldId = useId();

  function failure(cause: unknown) {
    return cause instanceof Error && cause.message
      ? cause.message
      : t("This request could not be completed.");
  }

  async function saveEdit() {
    const next = editText.trim();
    if (!stored || !next || inFlight.current) return;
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
          {stored ? (
            <Inline gap={2} wrap>
              <Badge tone="success" icon={<Check size={12} aria-hidden="true" />}>
                {t("Confirmed")}
              </Badge>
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
          ) : null}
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
