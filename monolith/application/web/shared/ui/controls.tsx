"use client";

import { useId } from "react";
import { Search } from "lucide-react";
import { Input, Rate, Segmented, ConfigProvider, type InputProps } from "./antd";

import { antdThemeFor } from "@/shared/antd/theme";
import { useTheme } from "@/shared/design";
import { cn } from "./styles";

export interface SearchFieldProps extends Omit<InputProps, "onChange" | "value"> {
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
    <Input
      type="search"
      aria-label={label}
      placeholder={placeholder ?? label}
      value={value}
      onChange={event => onChange?.(event.target.value)}
      onPressEnter={event => onSearch?.(event.currentTarget.value)}
      allowClear
      prefix={<Search aria-hidden className="h-4 w-4 text-[color:var(--color-text-subtle)]" />}
      className={cn(
        "h-control rounded-control border-transparent bg-muted hover:bg-[color-mix(in_srgb,var(--color-surface-muted)_78%,var(--color-border-strong))]",
        className,
      )}
      {...props}
    />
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
  return (
    <span className={cn("inline-flex items-center gap-1.5", className)}>
      <Rate
        disabled
        allowHalf
        value={value}
        className="!text-size-compact [&_.ant-rate-star]:!mr-0.5"
        style={{ color: "var(--color-star)" }}
        aria-hidden
      />
      {showValue ? (
        <span className="text-xs font-label text-foreground">{value.toFixed(1)}</span>
      ) : null}
      {typeof count === "number" ? (
        <span className="text-xs text-muted-foreground">({count})</span>
      ) : null}
      <span className="sr-only">{`Rated ${value.toFixed(1)} out of 5`}</span>
    </span>
  );
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: React.ReactNode;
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
  const { themeId, resolvedMode } = useTheme();
  // Each control is its own radio group. antd's fallback name is shared in test
  // environments, where two SegmentedControls on one page would uncheck each other.
  const name = useId();
  const control = (
    <Segmented<T>
      name={name}
      aria-label={label}
      value={value}
      onChange={onChange}
      options={options}
      block={block}
      className={cn("rounded-control", className)}
    />
  );
  // Surfaces mounted outside AntdProvider would otherwise paint antd's light
  // defaults on a dark surface. In dark modes this control takes the active
  // theme's dark antd tokens. Light output is unchanged.
  if (resolvedMode !== "dark") return control;
  return <ConfigProvider theme={antdThemeFor(themeId, "dark")}>{control}</ConfigProvider>;
}
