"use client";

import { Select as AntSelect, ConfigProvider } from "./antd";

import { antdThemeFor } from "@/shared/antd/theme";
import { useTheme } from "@/shared/design";
import { cn } from "./styles";

export interface SelectOption<T extends string> {
  value: T;
  label: React.ReactNode;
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
  const { themeId, resolvedMode } = useTheme();
  const control = (
    <AntSelect<T>
      aria-label={label}
      value={value}
      onChange={next => onChange(next)}
      options={options}
      disabled={disabled}
      className={cn(className)}
    />
  );
  // Surfaces mounted outside AntdProvider would otherwise paint antd's light defaults on a
  // dark surface. In dark modes this control takes the active theme's dark antd tokens.
  if (resolvedMode !== "dark") return control;
  return <ConfigProvider theme={antdThemeFor(themeId, "dark")}>{control}</ConfigProvider>;
}