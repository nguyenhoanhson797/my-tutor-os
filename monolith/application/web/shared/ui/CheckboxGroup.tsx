"use client";

import type { ReactNode } from "react";

import { Checkbox } from "./Checkbox";
import { cn } from "./styles";

export interface CheckboxOption<T extends string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

export interface CheckboxGroupProps<T extends string> {
  /** The checked values. Order follows the option list, not the click order. */
  value: readonly T[];
  onChange: (values: T[]) => void;
  options: readonly CheckboxOption<T>[];
  className?: string;
}

/**
 * A set of checkboxes that behaves as one control: ticking one yields the whole new set, so the
 * caller never has to merge arrays by hand and the order stays stable.
 */
export function CheckboxGroup<T extends string>({
  value,
  onChange,
  options,
  className,
}: CheckboxGroupProps<T>) {
  const toggle = (option: T, checked: boolean) => {
    const next = checked ? [...value, option] : value.filter(entry => entry !== option);
    onChange(options.map(entry => entry.value).filter(entry => next.includes(entry)));
  };

  return (
    <div className={cn("flex flex-col gap-1", className)}>
      {options.map(option => (
        <Checkbox
          key={option.value}
          checked={value.includes(option.value)}
          disabled={option.disabled}
          onChange={checked => toggle(option.value, checked)}
        >
          {option.label}
        </Checkbox>
      ))}
    </div>
  );
}
