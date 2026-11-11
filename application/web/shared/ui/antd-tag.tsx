"use client";

import type { HTMLAttributes, ReactNode } from "react";

import { Badge, type BadgeTone } from "./Badge";

/**
 * Compatibility bridge for feature files that import antd's Tag.
 *
 * The design-system Badge already owns the tinted pill contract, so Tag maps
 * antd's colour names onto badge tones instead of keeping a second label
 * implementation. Call sites keep their existing `color` spelling.
 */
export interface TagProps extends HTMLAttributes<HTMLSpanElement> {
  color?: string;
  icon?: ReactNode;
  bordered?: boolean;
  closable?: boolean;
  onClose?: () => void;
}

const COLOR_TONES: Record<string, BadgeTone> = {
  default: "neutral",
  success: "success",
  green: "success",
  lime: "success",
  warning: "warning",
  gold: "warning",
  orange: "warning",
  error: "danger",
  red: "danger",
  volcano: "danger",
  processing: "info",
  blue: "info",
  geekblue: "info",
  cyan: "teal",
  teal: "teal",
  purple: "violet",
  violet: "violet",
  magenta: "rose",
  pink: "rose",
  rose: "rose",
};

function toneFor(color?: string): BadgeTone {
  if (!color) return "neutral";
  return COLOR_TONES[color.toLowerCase()] ?? "neutral";
}

export function Tag({
  color,
  icon,
  bordered: _bordered,
  closable: _closable,
  onClose: _onClose,
  className,
  children,
  ...props
}: TagProps) {
  return (
    <Badge tone={toneFor(color)} icon={icon} className={className} {...props}>
      {children}
    </Badge>
  );
}

export default Tag;
