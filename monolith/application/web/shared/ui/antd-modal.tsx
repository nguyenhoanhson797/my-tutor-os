"use client";

import type { ReactNode } from "react";
import type { ModalProps as AntdModalProps } from "antd";
import { useTranslation } from "react-i18next";

import { Button } from "./Button";
import { Dialog } from "./Dialog";

/**
 * Compatibility bridge for feature files that import antd's Modal.
 *
 * The design-system Dialog owns focus trapping, Escape and backdrop handling.
 * This wrapper maps the antd props those call sites use (`open`, `title`,
 * `footer`, `onOk`, `okButtonProps`, ...) onto it, so a modal has one
 * implementation and one visual contract.
 */
export interface ModalProps
  extends Omit<
    AntdModalProps,
    "open" | "title" | "footer" | "width" | "onOk" | "onCancel"
  > {
  open?: boolean;
  /** Legacy antd spelling, still used by some call sites. */
  visible?: boolean;
  title?: ReactNode;
  footer?: ReactNode;
  width?: number | string;
  okText?: ReactNode;
  cancelText?: ReactNode;
  onOk?: () => void;
  onCancel?: () => void;
}

function dialogSize(width: ModalProps["width"]): "sm" | "md" | "lg" | "xl" {
  if (typeof width === "number") {
    if (width <= 420) return "sm";
    if (width <= 560) return "md";
    if (width <= 760) return "lg";
    return "xl";
  }
  // A CSS width (e.g. a layout token) is wider than the text dialog sizes.
  return width ? "xl" : "md";
}

export function Modal({
  open,
  visible,
  title,
  footer,
  width,
  okText,
  cancelText,
  onOk,
  onCancel,
  confirmLoading,
  maskClosable,
  keyboard,
  okButtonProps,
  cancelButtonProps,
  className,
  children,
}: ModalProps) {
  const { t } = useTranslation();
  const isOpen = open ?? visible ?? false;
  const busy = Boolean(confirmLoading);
  const defaultFooter =
    footer === undefined && onOk ? (
      <>
        <Button
          variant="secondary"
          disabled={cancelButtonProps?.disabled}
          onClick={onCancel}
        >
          {cancelText ?? t("Cancel")}
        </Button>
        <Button
          disabled={okButtonProps?.disabled}
          loading={Boolean(okButtonProps?.loading)}
          onClick={onOk}
        >
          {okText ?? t("OK")}
        </Button>
      </>
    ) : undefined;

  return (
    <Dialog
      open={isOpen}
      title={title ?? ""}
      size={dialogSize(width)}
      className={className}
      footer={footer === null ? undefined : (footer ?? defaultFooter)}
      busy={busy}
      closeOnBackdrop={maskClosable !== false}
      closeOnEscape={keyboard !== false}
      onClose={() => onCancel?.()}
    >
      {children}
    </Dialog>
  );
}

export default Modal;
