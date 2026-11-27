"use client";

import { useCallback, useRef, useState, type DragEvent } from "react";
import { useTranslation } from "react-i18next";
import { transferFiles, transferHasFiles, transferHasFolder } from "./assetDrop";

export interface AssetDropOptions {
  /** Receives the files to upload, already filtered for the surface. */
  onFiles: (files: File[]) => void;
  /**
   * Single-value surfaces (a cover, one media block) take the first file and
   * say so. Set this only where the surface can hold more than one upload.
   */
  multiple?: boolean;
  disabled?: boolean;
}

/**
 * Drag-and-drop for an upload surface. It only ever reacts to file drags:
 * text and links are left to the browser, and a folder is refused before
 * anything reaches the upload path.
 *
 * `dropProps` marks the element with `data-asset-drop`, which the window-level
 * drop guard uses to tell a real surface from the rest of the page.
 */
export function useAssetDrop({ onFiles, multiple = false, disabled = false }: AssetDropOptions) {
  const { t } = useTranslation();
  const [dragging, setDragging] = useState(false);
  const [notice, setNotice] = useState("");
  // dragenter/dragleave fire for every child element, so a plain boolean
  // flickers as the pointer moves across the surface's own contents.
  const depth = useRef(0);

  const reset = useCallback(() => {
    depth.current = 0;
    setDragging(false);
  }, []);

  const active = (event: DragEvent<HTMLElement>) =>
    !disabled && transferHasFiles(event.dataTransfer);

  const dropProps = {
    "data-asset-drop": "true",
    onDragEnter: (event: DragEvent<HTMLElement>) => {
      if (!active(event)) return;
      event.preventDefault();
      setNotice("");
      depth.current += 1;
      setDragging(true);
    },
    onDragOver: (event: DragEvent<HTMLElement>) => {
      if (!active(event)) return;
      event.preventDefault();
      if (event.dataTransfer) event.dataTransfer.dropEffect = "copy";
    },
    onDragLeave: (event: DragEvent<HTMLElement>) => {
      if (!active(event)) return;
      depth.current = Math.max(0, depth.current - 1);
      if (depth.current === 0) setDragging(false);
    },
    onDrop: (event: DragEvent<HTMLElement>) => {
      if (!active(event)) return;
      event.preventDefault();
      event.stopPropagation();
      reset();
      if (transferHasFolder(event.dataTransfer)) {
        setNotice(t("Folders cannot be uploaded. Choose files instead."));
        return;
      }
      const files = transferFiles(event.dataTransfer);
      if (files.length === 0) {
        setNotice(t("That drop did not include a file to upload."));
        return;
      }
      if (!multiple && files.length > 1) {
        const ignored = files.length - 1;
        // Name the count: a silent truncation reads as a bug.
        setNotice(
          ignored === 1
            ? t("Using the first file; 1 other was not uploaded.")
            : t("Using the first file; {{ignored}} others were not uploaded.", { ignored }),
        );
        onFiles(files.slice(0, 1));
        return;
      }
      onFiles(files);
    },
  };

  return { dragging, notice, dropProps };
}
