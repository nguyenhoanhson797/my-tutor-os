"use client";

import type { ReactNode } from "react";

import { Select as CompatSelect } from "./antd-compat/select";
import { cn } from "./styles";

export interface SelectOption<T extends string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

/** Pick one value from a short list. The accessible name is `label`; size it with `className`. */
export function Select<T extends string>({
  options,
  value,
  onChange,
  label,
  className,
  disabled = false,
}: {
  options: SelectOption<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  className?: string;
  disabled?: boolean;
}) {
  return (
    <CompatSelect<T>
      aria-label={label}
      value={value}
      onChange={next => onChange(next)}
      options={options}
      disabled={disabled}
      className={cn(className)}
    />
  );
}
