"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { useTranslation } from "react-i18next";
import { Alert, Button, Form, Input, Modal, Radio, Space } from "@/shared/ui/antd";
import { errorMessage, createCourse } from "./api";

export interface CreateCourseDialogProps {
  open: boolean;
  /** "Create with AI" stays hidden until the agent panel lands (T4.4). */
  agentAvailable: boolean;
  onCancel: () => void;
}

export function CreateCourseDialog({
  open,
  agentAvailable,
  onCancel,
}: CreateCourseDialogProps) {
  const { t } = useTranslation();
  const router = useRouter();
  const [title, setTitle] = useState("");
  const [mode, setMode] = useState<"blank" | "ai" | "tutor">("blank");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit() {
    if (!title.trim() || busy) return;
    if (mode === "tutor") {
      // The tutor builds the course in chat: no course is created here, the
      // first message carries the title and the chat sends it once.
      const prompt = t("Build the course “{{title}}” with me.", { title: title.trim() });
      router.push(`/learn/today?prompt=${encodeURIComponent(prompt)}&send=1`);
      onCancel();
      setTitle("");
      setMode("blank");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const course = await createCourse(title.trim());
      const path =
        mode === "ai" && agentAvailable
          ? `/create/courses/${course.id}/builder?agent=1`
          : `/create/courses/${course.id}/course`;
      router.push(path);
      onCancel();
      setTitle("");
      setMode("blank");
    } catch (caught) {
      setError(errorMessage(caught, t("Could not create the course. Please retry.")));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      title={t("Create a course")}
      onCancel={onCancel}
      destroyOnHidden
      footer={[
        <Button key="cancel" onClick={onCancel}>
          {t("Cancel")}
        </Button>,
        <Button
          key="create"
          type="primary"
          loading={busy}
          disabled={!title.trim()}
          onClick={() => void submit()}
        >
          {mode === "tutor"
            ? t("Build with your tutor")
            : mode === "ai" && agentAvailable
              ? t("Create with AI")
              : t("Create")}
        </Button>,
      ]}
    >
      <Form layout="vertical" className="pt-2">
        {error ? <Alert type="error" showIcon message={error} className="mb-4" /> : null}
        <Form.Item label={t("Course title")} htmlFor="studio-new-course-title">
          <Input
            id="studio-new-course-title"
            value={title}
            maxLength={200}
            autoFocus
            onChange={event => setTitle(event.target.value)}
            onPressEnter={() => void submit()}
          />
        </Form.Item>
        <Radio.Group
          value={mode}
          onChange={event => setMode(event.target.value as "blank" | "ai" | "tutor")}
          className="flex w-full flex-col gap-3"
        >
          <Radio value="blank" className="!items-start">
            <span className="block font-label">{t("Blank course")}</span>
            <span className="block text-xs text-muted-foreground">
              {t("Start from an empty outline and build it yourself.")}
            </span>
          </Radio>
          <Radio value="tutor" className="!items-start">
            <span className="block font-label">{t("Build with your tutor")}</span>
            <span className="block text-xs text-muted-foreground">
              {t("Open the tutor chat with your first message about this course.")}
            </span>
          </Radio>
          {agentAvailable ? (
            <Radio value="ai" className="!items-start">
              <span className="block font-label">{t("Create with AI")}</span>
              <span className="block text-xs text-muted-foreground">
                {t("Start a blank draft and open the builder with the agent panel.")}
              </span>
            </Radio>
          ) : null}
        </Radio.Group>
      </Form>
    </Modal>
  );
}
