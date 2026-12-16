"use client";

import { forwardRef, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode } from "react";

import { Button as KitButton, type ButtonSize, type ButtonVariant } from "./Button";

export interface ButtonProps {
  type?: "primary" | "default" | "dashed" | "text" | "link" | "button" | "submit" | "reset";
  danger?: boolean;
  ghost?: boolean;
  variant?: string;
  size?: "small" | "middle" | "large" | "sm" | "md" | "lg";
  loading?: boolean | { delay?: number; icon?: ReactNode };
  href?: string;
  target?: string;
  rel?: string;
  download?: boolean | string;
  block?: boolean;
  icon?: ReactNode;
  htmlType?: "button" | "submit" | "reset";
  disabled?: boolean;
  onClick?: (event: ReactMouseEvent<HTMLElement>) => void;
  onMouseDown?: (event: ReactMouseEvent<HTMLElement>) => void;
  className?: string;
  style?: CSSProperties;
  children?: ReactNode;
}

/**
 * Compatibility bridge for files that still import the antd Button name. It renders the kit Button,
 * never antd's button, and maps antd's `type`/`size`/`variant` onto the kit variants. Behaviour
 * props (loading, href, icon, block, htmlType, disabled, handlers) pass straight through.
 */
function variantFor({
  type,
  danger,
  ghost,
  variant,
}: {
  type: ButtonProps["type"];
  danger?: boolean;
  ghost?: boolean;
  variant?: string;
}): ButtonVariant {
  if (ghost) return danger ? "danger-text" : "ghost";
  if (danger) {
    const visual = type ?? variant;
    return visual === "text" || visual === "link" ? "danger-text" : "danger";
  }
  if (variant === "text") return "ghost";
  if (variant === "link") return "link";
  if (variant === "solid" || variant === "filled") return "primary";
  if (variant === "outlined" || variant === "dashed") return "secondary";
  switch (type) {
    case "primary":
      return "primary";
    case "text":
      return "ghost";
    case "link":
      return "link";
    case "dashed":
    case "default":
      return "secondary";
    default:
      // antd's default Button is the quiet, bordered one. A native submit/reset keeps the kit's
      // primary default; an explicit native button type stays quiet.
      return type === "submit" || type === "reset" ? "primary" : "secondary";
  }
}

function kitSize(size: ButtonProps["size"]): ButtonSize {
  if (size === "small" || size === "sm") return "sm";
  if (size === "large" || size === "lg") return "lg";
  return "md";
}

export const Button = forwardRef<HTMLButtonElement | HTMLAnchorElement, ButtonProps>(
  function Button({ type, danger, ghost, variant, size, loading, ...props }, ref) {
    const rawType = type as string | undefined;
    const nativeType =
      rawType === "button" || rawType === "submit" || rawType === "reset"
        ? (rawType as "button" | "submit" | "reset")
        : undefined;
    const rest = props as unknown as import("react").ComponentProps<typeof KitButton>;
    return (
      <KitButton
        ref={ref}
        variant={variantFor({ type, danger, ghost, variant })}
        size={kitSize(size)}
        type={nativeType}
        // antd allows `{ delay, icon }`; the kit only needs the pending state and draws its spinner.
        loading={typeof loading === "boolean" ? loading : Boolean(loading)}
        {...rest}
      />
    );
  },
);

export default Button;
