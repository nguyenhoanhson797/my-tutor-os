"use client";

import { useEffect, type RefObject } from "react";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function focusable(panel: HTMLElement): HTMLElement[] {
  return Array.from(panel.querySelectorAll<HTMLElement>(FOCUSABLE));
}

/**
 * While a panel is an overlay drawer it behaves like a modal surface: focus
 * moves into it, Tab cycles inside it, and closing it returns focus to the
 * control that opened it. A column never calls this hook, so the desktop
 * layout keeps the page's normal tab order.
 */
export function useDrawerFocus(ref: RefObject<HTMLElement | null>, active: boolean): void {
  useEffect(() => {
    if (!active) return;
    const panel = ref.current;
    if (!panel) return;
    const opener =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // Removing a focused node clears activeElement before React runs this
    // cleanup, so track whether focus was last inside instead of asking then.
    let focusInside = true;
    function onFocusOut(event: FocusEvent) {
      const next = event.relatedTarget;
      if (next instanceof Node && !panel!.contains(next)) focusInside = false;
    }

    (focusable(panel)[0] ?? panel).focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Tab") return;
      const items = focusable(panel!);
      if (items.length === 0) {
        event.preventDefault();
        panel!.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const current = document.activeElement;
      if (!panel!.contains(current)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && (current === first || current === panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && current === last) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener("keydown", onKeyDown, true);
    panel.addEventListener("focusout", onFocusOut);
    return () => {
      document.removeEventListener("keydown", onKeyDown, true);
      panel.removeEventListener("focusout", onFocusOut);
      if (opener && focusInside) opener.focus();
    };
  }, [active, ref]);
}
