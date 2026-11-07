"use client";

import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";

import type { ThreadChip } from "./thread";
import styles from "./tutor.module.css";

/**
 * The chips under the thread. The row is always in the page, even with no chip in it, so
 * focus has somewhere to return to after a step: `focusSignal` moves focus to the row.
 */
export function ThreadChips({
  chips,
  onChip,
  focusSignal,
}: {
  chips: ThreadChip[];
  onChip: (chip: ThreadChip) => void;
  focusSignal: number;
}) {
  const { t } = useTranslation();
  const row = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (focusSignal > 0) row.current?.focus();
  }, [focusSignal]);

  const labels: Record<ThreadChip, string> = {
    start: t("Start"),
    next: t("Next"),
    explain_differently: t("Explain differently"),
    show_example: t("Show an example"),
    try_again: t("Try again"),
  };

  return (
    <div
      ref={row}
      role="group"
      aria-label={t("Next steps")}
      tabIndex={-1}
      className={styles.chipRow}
    >
      {chips.map(chip => (
        <button
          key={chip}
          type="button"
          className={chip === "next" || chip === "start" ? styles.chipPrimary : styles.chip}
          onClick={() => onChip(chip)}
        >
          {labels[chip]}
        </button>
      ))}
    </div>
  );
}
