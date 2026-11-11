"use client";

import type { ReactNode } from "react";

import { InlineAlert, type InlineAlertProps } from "./InlineAlert";

/**
 * Compatibility bridge for feature files that import antd's Alert.
 *
 * The design-system InlineAlert owns the alert surface, icon and live-region
 * behaviour. This maps antd's `type`/`message`/`description`/`title` spelling
 * onto it so there is only one alert implementation.
 */
export interface AlertProps
  extends Omit<InlineAlertProps, "tone" | "title" | "appearance"> {
  type?: "success" | "info" | "warning" | "error";
  message?: ReactNode;
  title?: ReactNode;
  description?: ReactNode;
  showIcon?: boolean;
  banner?: boolean;
}

function toneFor(type: AlertProps["type"]): InlineAlertProps["tone"] {
  if (type === "error") return "danger";
  if (type === "warning") return "warning";
  if (type === "success") return "success";
  return "info";
}

export function Alert({
  type = "info",
  message,
  title,
  description,
  showIcon: _showIcon,
  banner: _banner,
  children,
  ...props
}: AlertProps) {
  const heading = title ?? message;
  const stringHeading = typeof heading === "string" ? heading : undefined;
  return (
    <InlineAlert
      role="alert"
      tone={toneFor(type)}
      title={stringHeading}
      {...props}
    >
      {stringHeading ? null : heading}
      {description ?? children}
    </InlineAlert>
  );
}

export default Alert;
