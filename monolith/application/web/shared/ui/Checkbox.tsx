"use client";

import { useId, type ReactNode } from "react";

import { cn, focusRing } from "./styles";

export interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
  disabled?: boolean;
  /** The visible label is the child; pass a description for the accessible name when it is not text. */
  "aria-label"?: string;
  className?: string;
}

/**
 * A labelled checkbox on a native input.
 *
 * The browser owns the state semantics, the keyboard behaviour and the form value; this only styles
 * the box and gives the label a focus ring, so it stays usable with a keyboard and a screen reader
 * without any of that being re-implemented here.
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
          "relative mt-0.5 h-4 w-4 shrink-0 appearance-none rounded-[4px] border border-[color:var(--color-border-control)] bg-background",
          "checked:border-primary checked:bg-primary",
          "after:absolute after:inset-0 after:hidden after:content-[''] after:bg-[color:var(--color-primary-foreground)]",
          "after:[clip-path:polygon(14%_44%,0_60%,38%_100%,100%_22%,84%_8%,35%_72%)]",
          "checked:after:block",
          focusRing,
          disabled && "cursor-not-allowed",
        )}
        {...rest}
      />
      <span className="min-w-0">{children}</span>
    </label>
  );
}
