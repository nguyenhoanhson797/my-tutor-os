"use client";

import { useId, type ReactNode } from "react";

import { cn, focusRing } from "./styles";

export interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
  disabled?: boolean;
  /** Form field name, for a native form post. */
  name?: string;
  required?: boolean;
  /** The visible label is the child; pass a description for the accessible name when it is not text. */
  "aria-label"?: string;
  className?: string;
}

/**
 * A labelled checkbox on a native input.
 *
 * The browser owns the state semantics, the keyboard behaviour and the form value; this only sets
 * the theme's accent colour, the focus ring and the label layout, so it stays usable with a keyboard
 * and a screen reader without any of that being re-implemented here.
 */
export function Checkbox({
  checked,
  onChange,
  children,
  disabled = false,
  className,
  ...rest
}: CheckboxProps) {
  const id = useId();

  return (
    <label
      htmlFor={id}
      className={cn(
        "flex cursor-pointer items-start gap-2 text-sm text-foreground",
        disabled && "cursor-not-allowed opacity-60",
        className,
      )}
    >
      <input
        id={id}
        type="checkbox"
        checked={checked}
        disabled={disabled}
        onChange={event => onChange(event.target.checked)}
        className={cn(
          "mt-0.5 h-4 w-4 shrink-0 accent-brand-text",
          focusRing,
          disabled && "cursor-not-allowed",
        )}
        {...rest}
      />
      <span className="min-w-0">{children}</span>
    </label>
  );
}
