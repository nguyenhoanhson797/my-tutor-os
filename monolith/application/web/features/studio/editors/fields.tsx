"use client";

import { useId } from "react";
import { Input, Select } from "@/shared/ui/antd";
import { useTranslation } from "react-i18next";
import { useSyncedState } from "../useSyncedState";

export function TextField({
  label,
  value,
  onChange,
  multiline = false,
  rows = 3,
  allowEmpty = false,
  placeholder,
  maxLength,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  multiline?: boolean;
  rows?: number;
  allowEmpty?: boolean;
  placeholder?: string;
  maxLength?: number;
}) {
  const id = useId();
  const [local, setLocal] = useSyncedState(value);

  function commit() {
    const next = local;
    if (!allowEmpty && !next.trim()) {
      setLocal(value);
      return;
    }
    if (next !== value) onChange(next);
  }

  return (
    <label htmlFor={id} className="block text-sm">
      <span className="mb-1 block font-label text-foreground">{label}</span>
      {multiline ? (
        <Input.TextArea
          id={id}
          value={local}
          rows={rows}
          maxLength={maxLength}
          placeholder={placeholder}
          onChange={event => setLocal(event.target.value)}
          onBlur={commit}
        />
      ) : (
        <Input
          id={id}
          value={local}
          maxLength={maxLength}
          placeholder={placeholder}
          onChange={event => setLocal(event.target.value)}
          onBlur={commit}
          onPressEnter={commit}
        />
      )}
    </label>
  );
}

export function SelectField<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T | null | undefined;
  options: { value: T; label: string }[];
  onChange: (value: T) => void;
}) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <label htmlFor={id} className="block text-sm">
      <span className="mb-1 block font-label text-foreground">{label}</span>
      <Select
        id={id}
        value={value ?? undefined}
        placeholder={t("Choose an option")}
        options={options}
        onChange={onChange}
        className="w-full"
      />
    </label>
  );
}
