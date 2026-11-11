"use client";

import { Switch } from "@/shared/ui/antd";

/**
 * Settings on/off control. A thin wrapper over the kit Switch so every settings
 * toggle draws the same way. `label` becomes the switch's accessible name.
 */
export function Toggle({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label?: string;
}) {
  return (
    <Switch
      checked={checked}
      disabled={disabled}
      aria-label={label}
      onChange={(next) => onChange(next)}
    />
  );
}
