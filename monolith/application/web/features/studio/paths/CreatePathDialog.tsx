"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { Alert, Button, Form, Input, Modal } from "@/shared/ui/antd";

import { errorMessage } from "../api";
import { createPath } from "./api";

export function visibilityLabel(visibility: string, t: (key: string) => string): string {
  switch (visibility) {
    case "private":
      return t("Private");
    case "unlisted":
      return t("Unlisted");
    case "public":
      return t("Public");
    default:
      return visibility;
  }
}

export function levelLabel(level: string, t: (key: string) => string): string {
  switch (level) {
    case "beginner":
      return t("Beginner");
    case "intermediate":
      return t("Intermediate");
    case "advanced":
      return t("Advanced");
    default:
      return level;
  }
}

export interface CreatePathDialogProps {
  open: boolean;
  onCancel: () => void;
}

/**
 * Creating a path asks one question: its title. Description, topic, level and
 * visibility keep the payload's defaults and are edited later in the path
 * editor, which owns all of them.
 */
export function CreatePathDialog({ open, onCancel }: CreatePathDialogProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function close() {
    setTitle("");
    setError("");
    onCancel();
  }

  async function submit() {
    const trimmed = title.trim();
    if (!trimmed || busy) return;
    setBusy(true);
    setError("");
    try {
      const path = await createPath({
        title: trimmed,
        description: "",
        topic: "",
        // The editor's defaults; everything here is editable in the editor.
        level: "beginner",
        visibility: "private",
        // A new path starts empty; courses are added in the editor.
        items: [],
      });
      close();
      router.push(`/create/paths/${path.id}`);
    } catch (caught) {
      setError(errorMessage(caught, t("Could not create the path. Please retry.")));
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      title={t("Create a path")}
      onCancel={close}
      destroyOnHidden
      footer={[
        <Button key="cancel" onClick={close}>
          {t("Cancel")}
        </Button>,
        <Button
          key="create"
          type="primary"
          loading={busy}
          disabled={!title.trim()}
          onClick={() => void submit()}
        >
          {t("Create")}
        </Button>,
      ]}
    >
      <Form layout="vertical" className="pt-2">
        {error ? <Alert type="error" showIcon message={error} className="mb-4" /> : null}
        <Form.Item label={t("Path title")} htmlFor="studio-new-path-title">
          <Input
            id="studio-new-path-title"
            value={title}
            maxLength={200}
            autoFocus
            onChange={event => setTitle(event.target.value)}
            onPressEnter={() => void submit()}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}
