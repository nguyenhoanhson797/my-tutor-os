"use client";

import { useId, type InputHTMLAttributes, type ReactNode } from "react";
import { Search } from "lucide-react";

import { cn } from "./styles";
import { useControlDepth } from "./control-depth";

export interface SearchFieldProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, "onChange" | "value" | "type"> {
  value?: string;
  onChange?: (value: string) => void;
  onSearch?: (value: string) => void;
  label: string;
}

/** Search input with the shell's search styling. */
export function SearchField({
  value,
  onChange,
  onSearch,
  label,
  className,
  placeholder,
  ...props
}: SearchFieldProps) {
  return (
    <span className="relative flex w-full items-center">
      <span className="pointer-events-none absolute left-2.5 inline-flex items-center text-[color:var(--color-text-subtle)]">
        <Search aria-hidden className="h-4 w-4" />
      </span>
      <input
        type="search"
        aria-label={label}
        placeholder={placeholder ?? label}
        value={value}
        onChange={event => onChange?.(event.target.value)}
        onKeyDown={event => {
          if (event.key === "Enter") onSearch?.(event.currentTarget.value);
        }}
        className={cn(
          "h-control w-full rounded-control border border-transparent bg-muted pl-8 pr-2.5 text-sm text-foreground placeholder:text-muted-foreground hover:bg-[color-mix(in_srgb,var(--color-surface-muted)_78%,var(--color-border-strong))] focus:border-border-strong focus-visible:outline-none",
          className,
        )}
        {...props}
      />
    </span>
  );
}

export interface RatingProps {
  value: number;
  count?: number;
  showValue?: boolean;
  className?: string;
}

/** Read-only star rating with an optional review count. */
export function Rating({ value, count, showValue = true, className }: RatingProps) {
  const full = Math.round(value * 2) / 2;
  return (
    <span className={cn("inline-flex items-center gap-1.5", className)}>
      <span
        className="ant-rate inline-flex items-center gap-0.5 text-sm"
        style={{ color: "var(--color-star)" }}
        aria-hidden="true"
      >
        {Array.from({ length: 5 }, (_, index) => {
          const star = index + 1;
          const filled = full >= star;
          const half = !filled && full >= star - 0.5;
          return (
            <span
              key={star}
              className={cn(
                "ant-rate-star",
                filled ? "ant-rate-star-full" : half ? "ant-rate-star-half" : "ant-rate-star-zero",
              )}
            >
              {filled ? "★" : half ? "⯨" : "☆"}
            </span>
          );
        })}
      </span>
      {showValue ? (
        <span className="text-xs font-label text-foreground">{value.toFixed(1)}</span>
      ) : null}
      {typeof count === "number" ? (
        <span className="text-xs text-muted-foreground">({count})</span>
      ) : null}
    </span>
  );
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  disabled?: boolean;
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
  label,
  className,
  block = false,
}: {
  options: SegmentedOption<T>[];
  value: T;
  onChange: (value: T) => void;
  label: string;
  className?: string;
  block?: boolean;
}) {
  const name = useId();
  const depth = useControlDepth();
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className={cn(
        "ant-segmented inline-flex items-center rounded-control bg-muted p-0.5",
        depth.track,
        block && "flex w-full",
        className,
      )}
    >
      <div className={cn("ant-segmented-group inline-flex items-center gap-0.5", block && "flex w-full")}>
        {options.map(option => {
          const selected = option.value === value;
          return (
            <label
              key={option.value}
              className={cn(
                "ant-segmented-item inline-flex cursor-pointer items-center justify-center gap-1 rounded-control px-2.5 py-1 text-sm transition-colors focus-within:outline focus-within:outline-2 focus-within:outline-ring",
                selected && "ant-segmented-item-selected",
                selected
                  ? cn("bg-card font-strong text-foreground", depth.part || "shadow-control")
                  : "text-muted-foreground hover:text-foreground",
                block && "flex-1",
                option.disabled && "cursor-not-allowed opacity-50",
              )}
            >
              <input
                type="radio"
                name={name}
                value={option.value}
                checked={selected}
                disabled={option.disabled}
                className="sr-only"
                onChange={() => onChange(option.value)}
              />
              <span className="ant-segmented-item-label">{option.label}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}
