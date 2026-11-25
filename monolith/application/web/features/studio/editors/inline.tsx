"use client";

import { useSyncedState } from "../useSyncedState";
import styles from "./inline.module.css";

/** The editing surface wrapper: sets the field scale for one block card. */
export function InlineSurface({
  children,
  className = "",
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return <div className={`${styles.inline} ${className}`}>{children}</div>;
}

/**
 * A field that sits where the content sits. Keystrokes stay local and commit on
 * blur (or Enter for a single line), so typing never rewrites the draft and
 * never re-renders the lesson.
 */
export function InlineField({
  label,
  value,
  onChange,
  multiline = false,
  rows = 3,
  allowEmpty = false,
  placeholder,
  maxLength,
  className = "",
  scale = "",
  spellCheck,
  ariaDescribedBy,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  rows?: number;
  allowEmpty?: boolean;
  placeholder?: string;
  maxLength?: number;
  className?: string;
  scale?: string;
  spellCheck?: boolean;
  ariaDescribedBy?: string;
}) {
  const [local, setLocal] = useSyncedState(value);

  function commit() {
    const next = local;
    if (!allowEmpty && !next.trim()) {
      setLocal(value);
      return;
    }
    if (next !== value) onChange(next);
  }

  const shared = {
    "aria-label": label,
    "aria-describedby": ariaDescribedBy,
    value: local,
    maxLength,
    placeholder,
    spellCheck,
    className: `${styles.field} ${scale} ${className}`.trim(),
  };

  if (multiline) {
    return (
      <textarea
        {...shared}
        rows={rows}
        onChange={event => setLocal(event.target.value)}
        onBlur={commit}
      />
    );
  }
  return (
    <input
      {...shared}
      type="text"
      onChange={event => setLocal(event.target.value)}
      onBlur={commit}
      onKeyDown={event => {
        if (event.key === "Enter") commit();
      }}
    />
  );
}

/** A compact selector for a content-level choice (language, level, variant). */
export function InlineSelect<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  return (
    <select
      aria-label={label}
      className={styles.select}
      value={value}
      onChange={event => onChange(event.target.value as T)}
    >
      {options.map(option => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

/** A 40px icon button that does not inherit the learner button chrome. */
export function InlineIconButton({
  label,
  onClick,
  disabled,
  danger,
  children,
}: {
  label: string;
  onClick: () => void;
  disabled?: boolean;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      disabled={disabled}
      onClick={event => {
        event.stopPropagation();
        onClick();
      }}
      className={`${styles.icon} ${danger ? styles.iconDanger : ""}`}
    >
      {children}
    </button>
  );
}

/** A visible label above a field whose own aria-label is already the label. */
export function InlineLabeled({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <div>
      <span className={styles.label}>{label}</span>
      {children}
    </div>
  );
}
