"use client";

import { useId, type ReactNode } from "react";

import { cn, focusRing } from "./styles";

export interface RadioOption<T extends string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

export interface RadioGroupProps<T extends string> {
  /** The selected value. Pass `""` when an "all" option represents no filter. */
  value: T;
  onChange: (value: T) => void;
  options: readonly RadioOption<T>[];
  /** Shared radio name; generated when omitted. */
  name?: string;
  "aria-label"?: string;
  className?: string;
}

/**
 * A single-select group on native radios: the browser owns arrow-key movement and the roving
 * focus, so the group stays keyboard-navigable exactly as a platform radio group does.
 */
export function RadioGroup<T extends string>({
  value,
  onChange,
  options,
  name,
  className,
  ...rest
}: RadioGroupProps<T>) {
  const generated = useId();
  const groupName = name ?? generated;

  return (
    <div role="radiogroup" className={cn("flex flex-col gap-1", className)} {...rest}>
      {options.map(option => (
        <label
          key={option.value}
          className={cn(
            "flex cursor-pointer items-start gap-2 text-sm text-foreground",
            option.disabled && "cursor-not-allowed opacity-60",
          )}
        >
          <input
            type="radio"
            name={groupName}
            value={option.value}
            checked={value === option.value}
            disabled={option.disabled}
            onChange={() => onChange(option.value)}
            className={cn(
              "relative mt-0.5 h-4 w-4 shrink-0 appearance-none rounded-full border border-[color:var(--color-border-control)] bg-background",
              "checked:border-primary",
              "after:absolute after:inset-[3px] after:hidden after:content-[''] after:rounded-full after:bg-primary",
              "checked:after:block",
              focusRing,
            )}
          />
          <span className="min-w-0">{option.label}</span>
        </label>
      ))}
    </div>
  );
}
