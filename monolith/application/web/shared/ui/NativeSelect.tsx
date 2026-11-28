"use client";

import { ChevronDown } from "lucide-react";

import { fieldClass } from "./control-class";
import { cn } from "./styles";

export interface NativeSelectOption<T extends string> {
  value: T;
  label: string;
}

export interface NativeSelectProps<T extends string> {
  value: T;
  onChange: (value: T) => void;
  options: readonly NativeSelectOption<T>[];
  /** The accessible name; a visible label is the caller's job. */
  "aria-label": string;
  disabled?: boolean;
  className?: string;
}

/**
 * A single-select list on the platform `<select>`.
 *
 * The kit's `Select` is the antd-backed one with searchable menus; this one exists for the places
 * that only need a short, fixed list — the platform popup already handles the keyboard, the mobile
 * picker and the screen-reader announcement, and `@/shared/ui/antd` never enters the bundle.
 */
export function NativeSelect<T extends string>({
  value,
  onChange,
  options,
  disabled = false,
  className,
  ...rest
}: NativeSelectProps<T>) {
  return (
    <span className={cn("relative inline-flex min-w-0 items-center", className)}>
      <select
        value={value}
        disabled={disabled}
        onChange={event => onChange(event.target.value as T)}
        className={cn(
          fieldClass("md", "cursor-pointer appearance-none pr-9 font-label"),
          disabled && "cursor-not-allowed",
        )}
        {...rest}
      >
        {options.map(option => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
      <ChevronDown
        aria-hidden="true"
        className="pointer-events-none absolute right-3 h-4 w-4 text-muted-foreground"
      />
    </span>
  );
}
