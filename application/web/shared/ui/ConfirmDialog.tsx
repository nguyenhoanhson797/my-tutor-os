"use client";

import type { ReactNode } from "react";
import { useTranslation } from "react-i18next";

import { Button } from "./Button";
import { Dialog } from "./Dialog";

export interface ConfirmDialogProps {
  open: boolean;
  title: string;
  /** Body content — plain text or richer markup (e.g. an avatar row). */
  children?: ReactNode;
  confirmLabel: string;
  cancelLabel?: string;
  /** "danger" renders a red confirm button for destructive actions. */
  tone?: "default" | "danger";
  /** Disables the buttons while the action is pending. */
  busy?: boolean;
  busyLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

/**
 * Confirmation dialog built on the canonical shared Dialog. It inherits the
 * focus trap, focus restoration, Escape/backdrop handling and scroll lock,
 * and keeps the cancel button as the initial focus target so a stray Enter
 * never triggers a destructive action.
 */
export function ConfirmDialog({
  open,
  title,
  children,
  confirmLabel,
  cancelLabel,
  tone = "default",
  busy = false,
  busyLabel,
  onConfirm,
  onCancel,
}: ConfirmDialogProps) {
  const { t } = useTranslation();

  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title={title}
      size="sm"
      alert
      busy={busy}
      footer={
        <>
          <Button
            variant="ghost"
            onClick={onCancel}
            disabled={busy}
            data-autofocus
          >
            {cancelLabel ?? t("Cancel")}
          </Button>
          <Button
            variant={tone === "danger" ? "danger" : "primary"}
            onClick={onConfirm}
            loading={busy}
          >
            {busy ? (busyLabel ?? confirmLabel) : confirmLabel}
          </Button>
        </>
      }
    >
      {children ? (
        <div className="text-sm leading-relaxed text-muted-foreground">
          {children}
        </div>
      ) : null}
    </Dialog>
  );
}
