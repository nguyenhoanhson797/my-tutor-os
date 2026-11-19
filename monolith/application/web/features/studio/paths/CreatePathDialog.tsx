"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { Alert, Button, Form, Input, Modal, Select } from "@/shared/ui/antd";

import { errorMessage } from "../api";
import { createPath, type StudioLevel, type StudioVisibility } from "./api";

const LEVELS: StudioLevel[] = ["beginner", "intermediate", "advanced"];
const VISIBILITIES: StudioVisibility[] = ["private", "unlisted", "public"];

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

export function CreatePathDialog({ open, onCancel }: CreatePathDialogProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [topic, setTopic] = useState("");
  const [level, setLevel] = useState<StudioLevel>("beginner");
  const [visibility, setVisibility] = useState<StudioVisibility>("private");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  function close() {
    setTitle("");
    setDescription("");
    setTopic("");
    setLevel("beginner");
    setVisibility("private");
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
        description: description.trim(),
        topic: topic.trim(),
        level,
        visibility,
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
        <Form.Item label={t("Description")} htmlFor="studio-new-path-description">
          <Input.TextArea
            id="studio-new-path-description"
            value={description}
            maxLength={20000}
            rows={3}
            onChange={event => setDescription(event.target.value)}
          />
        </Form.Item>
        <Form.Item label={t("Topic")} htmlFor="studio-new-path-topic">
          <Input
            id="studio-new-path-topic"
            value={topic}
            maxLength={80}
            onChange={event => setTopic(event.target.value)}
          />
        </Form.Item>
        <Form.Item label={t("Level")} htmlFor="studio-new-path-level">
          <Select
            id="studio-new-path-level"
            value={level}
            onChange={value => setLevel(value)}
            options={LEVELS.map(option => ({ value: option, label: levelLabel(option, t) }))}
          />
        </Form.Item>
        <Form.Item label={t("Visibility")} htmlFor="studio-new-path-visibility">
          <Select
            id="studio-new-path-visibility"
            value={visibility}
            onChange={value => setVisibility(value)}
            options={VISIBILITIES.map(option => ({
              value: option,
              label: visibilityLabel(option, t),
            }))}
          />
        </Form.Item>
      </Form>
    </Modal>
  );
}
