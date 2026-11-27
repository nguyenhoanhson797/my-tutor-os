"use client";

import { useEffect } from "react";
import { transferHasFiles } from "@/shared/upload/assetDrop";

/**
 * A file dropped outside an upload surface would otherwise navigate the whole
 * window to `file:///...`, which in the desktop shell leaves the app looking
 * broken. Upload surfaces opt in with `data-asset-drop` (see
 * shared/upload/useAssetDrop); everywhere else a file drop is swallowed here.
 *
 * A bare `<input type="file">` accepts a drop natively, so it keeps working.
 * Text and link drags are never touched, so dropping a URL onto the address bar
 * or text into a field still works.
 */
export default function ExternalDropGuard() {
  useEffect(() => {
    const block = (event: DragEvent) => {
      if (!transferHasFiles(event.dataTransfer)) return;
      if (isDropTarget(event.target)) return;
      event.preventDefault();
    };
    document.addEventListener("dragover", block);
    document.addEventListener("drop", block);
    return () => {
      document.removeEventListener("dragover", block);
      document.removeEventListener("drop", block);
    };
  }, []);

  return null;
}

function isDropTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false;
  return (
    target.closest("[data-asset-drop]") !== null ||
    target.closest('input[type="file"]') !== null
  );
}
