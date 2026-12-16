"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";

import { IconButton } from "./IconButton";
import { cn, panelChrome } from "./styles";

export interface DrawerProps {
  open: boolean;
  onClose: () => void;
  title: ReactNode;
  children: ReactNode;
  /** The edge the panel is anchored to. */
  placement?: "start" | "end";
  className?: string;
}

/**
 * A side panel for the narrow-screen path into a filter or a menu.
 *
 * It is a native `<dialog>` opened with `showModal()`, which is the whole point: the browser owns
 * the focus trap, makes the page behind it inert, closes on Escape and returns focus to the control
 * that opened it. None of that is re-implemented here, so the panel cannot drift from the platform
 * behaviour the way a hand-built overlay does.
 */
export function Drawer({
  open,
  onClose,
  title,
  children,
  placement = "end",
  className,
}: DrawerProps) {
  const { t } = useTranslation();
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    if (open && !node.open) {
      // jsdom has no modal dialog methods; keep the open attribute in sync so tests can render.
      if (typeof node.showModal === "function") node.showModal();
      else node.setAttribute("open", "");
    }
    if (!open && node.open) {
      if (typeof node.close === "function") node.close();
      else node.removeAttribute("open");
    }
  }, [open]);

  useEffect(() => {
    const node = dialog.current;
    if (!node) return;
    // Escape and the platform's close gesture surface as `cancel`; keep the caller's state in step.
    const handleCancel = (event: Event) => {
      event.preventDefault();
      onClose();
    };
    node.addEventListener("cancel", handleCancel);
    return () => node.removeEventListener("cancel", handleCancel);
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  return (
    <dialog
      ref={dialog}
      aria-labelledby={titleId}
      // The UA centres a modal dialog with `margin: auto`; a side panel is edge-anchored, and the
      // inline value is the one declaration the platform does not let a utility override.
      style={{ margin: 0 }}
      className={cn(
        "fixed inset-y-0 h-dvh w-[320px] max-w-[85vw] max-h-none border-0 bg-transparent p-0",
        placement === "end" ? "right-0" : "left-0",
        "backdrop:bg-overlay",
      )}
    >
      {/* The panel is mounted only while it is open: a closed drawer is an empty dialog, so a
          desktop visit never pays to render the filter panel twice. */}
      {open ? (
        <div
          className={cn(
            panelChrome,
            "surface-raised flex h-full flex-col overflow-hidden rounded-none text-foreground",
            className,
          )}
        >
          <header className="flex items-center justify-between gap-3 border-b border-border px-4 py-3">
            <h2 id={titleId} className="text-base font-strong leading-6">
              {title}
            </h2>
            <IconButton
              onClick={onClose}
              label={t("Close")}
              icon={<X aria-hidden="true" className="h-4 w-4" />}
              size="sm"
            />
          </header>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
        </div>
      ) : null}
    </dialog>
  );
}
