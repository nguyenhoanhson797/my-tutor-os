"use client";

import { useTranslation } from "react-i18next";
import { Alert, Button, Space } from "@/shared/ui/antd";
import { useStudio } from "./StudioContext";
import { draftReasonLabel } from "./labels";

/**
 * Status-driven guidance for the frozen T2.1 controller. Save, undo and redo
 * stay unavailable while the draft cannot accept another batch:
 * invalid (422), conflict (412 rebase failed) or error (non-retryable 4xx).
 */
export function DraftStatusBanner() {
  const { t } = useTranslation();
  const { draft, reload } = useStudio();
  if (draft.status === "saved" || draft.status === "saving") return null;

  if (draft.status === "offline") {
    return (
      <Alert
        type="warning"
        showIcon
        className="mb-4 shrink-0"
        message={t("You are offline. Your edits are kept and will retry.")}
        action={
          <Button size="small" onClick={() => void draft.flush().catch(() => undefined)}>
            {t("Retry save")}
          </Button>
        }
      />
    );
  }

  if (draft.status === "invalid") {
    return (
      <Alert
        type="error"
        showIcon
        className="mb-4 shrink-0"
        message={t("The server rejected {{count}} block edits.", {
          count: draft.rejected.length,
        })}
        description={
          <Space direction="vertical" size={2}>
            <span>
              {t("Operation {{index}} failed: {{reason}}", {
                index: (draft.error?.index ?? 0) + 1,
                reason: draftReasonLabel(draft.error?.reason ?? "", t),
              })}
            </span>
            <span>{t("Your other edits are paused until you resolve this.")}</span>
          </Space>
        }
        action={
          <Button danger size="small" onClick={() => draft.discardRejected()}>
            {t("Discard rejected changes")}
          </Button>
        }
      />
    );
  }

  if (draft.status === "conflict") {
    return (
      <Alert
        type="error"
        showIcon
        className="mb-4 shrink-0"
        message={t("This draft changed elsewhere and your unsent edits could not be replayed.")}
        description={t("Reload the draft to review the latest saved version.")}
        action={
          <Button size="small" onClick={reload}>
            {t("Reload draft")}
          </Button>
        }
      />
    );
  }

  return (
    <Alert
      type="error"
      showIcon
      className="mb-4 shrink-0"
      message={t("This draft could not be saved. Reload it or sign in again.")}
      action={
        <Button size="small" onClick={reload}>
          {t("Reload draft")}
        </Button>
      }
    />
  );
}
