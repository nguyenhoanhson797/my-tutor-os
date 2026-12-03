"use client";

import {
  useEffect,
  useId,
  useRef,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from "react";
import { X } from "lucide-react";
import { useTranslation } from "react-i18next";
import { IconButton } from "./IconButton";
import { cn, panelChrome } from "./styles";

const FOCUSABLE =
  'a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

export interface OverlayPanelProps {
  open: boolean;
  title: ReactNode;
  children: ReactNode;
  onClose: () => void;
  /** `bottom` is the touch context sheet; `right` is the desktop companion rail. */
  placement?: "bottom" | "right";
  /**
   * `wide` is the two-pane desktop layout (the agent activity drawer, item 79):
   * the `right` panel widens to `w-activity-drawer` so a tree and one row's
   * detail fit side by side. Below `lg` it is the same bottom sheet as `md`.
   */
  size?: "md" | "wide";
  footer?: ReactNode;
  closeLabel?: string;
  /**
   * Replaces the built-in `<h2>` title bar. The caller owns the whole header
   * (its own heading, the close button and any actions) and names it through
   * `aria-label`, because `aria-labelledby` cannot point at markup the panel
   * did not render. The focus trap, Escape and backdrop contract are unchanged.
   */
  header?: ReactNode;
  "aria-label"?: string;
  /**
   * Replaces the default Escape-to-close behaviour. The agent activity drawer
   * uses it to close its detail pane first and the drawer second (item 79,
   * memo §4); every other caller leaves it out and Escape closes the panel.
   */
  onEscape?: () => void;
  className?: string;
}

/**
 * A non-centred overlay surface: a bottom sheet on touch widths and a right
 * hand panel on desktop. Same focus trap, Escape and backdrop contract as
 * Dialog, but the body scrolls inside the panel so the shell keeps owning the
 * page scroll. Used for the context rails on mobile (Today and Lesson context).
 */
export function OverlayPanel({
  open,
  title,
  children,
  onClose,
  placement = "bottom",
  size = "md",
  footer,
  closeLabel,
  header,
  onEscape,
  "aria-label": ariaLabel,
  className,
}: OverlayPanelProps) {
  const { t } = useTranslation();
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const previous = document.activeElement as HTMLElement | null;
    const frame = requestAnimationFrame(() => {
      const root = panelRef.current;
      const target =
        root?.querySelector<HTMLElement>("[data-autofocus]") ??
        root?.querySelector<HTMLElement>(FOCUSABLE) ??
        root;
      target?.focus();
    });
    return () => {
      cancelAnimationFrame(frame);
      if (previous && document.contains(previous)) previous.focus();
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      if (onEscape) onEscape();
      else onClose();
    };
    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [open, onClose, onEscape]);

  if (!open) return null;

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Tab") return;
    const focusable = Array.from(
      panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [],
    );
    if (focusable.length === 0) {
      event.preventDefault();
      panelRef.current?.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && document.activeElement === first) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  };

  const handleBackdrop = (event: MouseEvent<HTMLDivElement>) => {
    if (event.target === event.currentTarget) onClose();
  };

  const bottom = placement === "bottom";

  return (
    <div
      className={cn(
        "fixed inset-0 z-dialog flex bg-overlay backdrop-blur-soft",
        bottom ? "items-end justify-center" : "items-stretch justify-end",
      )}
      onMouseDown={handleBackdrop}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={header ? undefined : titleId}
        aria-label={header ? ariaLabel : undefined}
        tabIndex={-1}
        onKeyDown={handleKeyDown}
        className={cn(
          panelChrome,
          "surface-raised flex flex-col overflow-hidden text-foreground",
          bottom
            ? "max-h-dialog-cap-height w-full rounded-t-panel"
            : size === "wide"
              ? "h-full w-activity-drawer max-w-full border-l border-border"
              : "h-full w-[var(--dimension-tutor-drawer)] max-w-full border-l border-border",
          className,
        )}
      >
        {bottom ? (
          <span aria-hidden className="mx-auto mt-2 h-1 w-10 shrink-0 rounded-chip bg-border-strong" />
        ) : null}
        {header ? (
          header
        ) : (
          <header className="flex shrink-0 items-center justify-between gap-4 border-b border-border px-5 py-3">
            <h2 id={titleId} className="min-w-0 truncate text-base font-strong leading-6">
              {title}
            </h2>
            <IconButton
              label={closeLabel ?? t("Close")}
              icon={<X aria-hidden className="h-4 w-4" />}
              size="sm"
              onClick={onClose}
            />
          </header>
        )}
        <div className={cn("min-h-0 flex-1", header ? "flex flex-col overflow-hidden" : "overflow-y-auto px-5 py-4")}>
          {children}
        </div>
        {footer ? (
          <footer className="flex shrink-0 items-center justify-end gap-2 border-t border-border px-5 py-3">
            {footer}
          </footer>
        ) : null}
      </div>
    </div>
  );
}
