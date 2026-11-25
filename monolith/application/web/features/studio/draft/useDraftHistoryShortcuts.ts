"use client";

import { useEffect } from "react";
import { draftBlocked } from "../draftStatus";
import { useStudio } from "../StudioContext";

/**
 * Ctrl/Cmd+Z and Ctrl/Cmd+Shift+Z undo and redo draft edits anywhere in the
 * builder, except inside a text field, where the browser's own history wins.
 * The floating text bar does not carry history buttons, so this is the shortcut
 * surface the old toolbar row used to hold.
 */
export function useDraftHistoryShortcuts() {
  const { draft } = useStudio();

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (!(event.ctrlKey || event.metaKey) || event.key.toLowerCase() !== "z") return;
      const element = event.target as HTMLElement | null;
      if (
        element?.tagName === "INPUT" ||
        element?.tagName === "TEXTAREA" ||
        element?.isContentEditable
      ) {
        return;
      }
      if (draftBlocked(draft.status)) return;
      event.preventDefault();
      if (event.shiftKey) {
        if (draft.canRedo) draft.redo();
      } else if (draft.canUndo) {
        draft.undo();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [draft]);
}
