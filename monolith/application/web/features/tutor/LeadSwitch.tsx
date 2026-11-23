"use client";

import { useId } from "react";
import { useTranslation } from "react-i18next";

import { leadLabel } from "@/features/learner-home/onboarding/steps";
import { TUTOR_LEADS } from "@/features/learner-home/memory/types";

import type { LeadLevel } from "./thread";
import styles from "./tutor.module.css";

/** Changes how much the tutor leads. The choice is saved by the caller and applies to the next step. */
export function LeadSwitch({
  value,
  onChange,
  disabled,
}: {
  value: LeadLevel;
  onChange: (level: LeadLevel) => void;
  disabled?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className={styles.leadSwitch}>
      <label htmlFor={id} className={styles.leadLabel}>
        {t("Tutor style")}
      </label>
      <select
        id={id}
        className={styles.leadSelect}
        value={value}
        disabled={disabled}
        onChange={event => onChange(event.target.value as LeadLevel)}
      >
        {TUTOR_LEADS.map(level => (
          <option key={level} value={level}>
            {leadLabel(level, t)}
          </option>
        ))}
      </select>
    </div>
  );
}
