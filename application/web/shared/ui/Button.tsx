"use client";

import { forwardRef, type ComponentRef } from "react";
import { Button as AntdButton, type ButtonProps as AntdButtonProps } from "antd";
import { Loader2 } from "lucide-react";

import { cn, controlShape, focusRing } from "./styles";

export type ButtonVariant =
  | "primary"
  | "ink"
  | "secondary"
  | "soft"
  | "success"
  | "start"
  | "danger"
  | "link"
  | "ghost";
export type ButtonSize = "sm" | "md" | "lg";

export interface ButtonProps
  extends Omit<AntdButtonProps, "type" | "size" | "variant"> {
  variant?: ButtonVariant;
  size?: ButtonSize | "small" | "middle" | "large";
  /**
   * Accepts antd's visual type ("primary", "default", ...) and the native
   * button type ("button", "submit", "reset"). Native values map to antd's
   * `htmlType`, so existing form buttons keep working.
   */
  type?: AntdButtonProps["type"] | "button" | "submit" | "reset";
}

const VARIANT_CLASS: Record<ButtonVariant, string> = {
  primary: "",
  ink: "mt-btn-ink",
  secondary: "mt-btn-secondary",
  soft: "mt-btn-soft",
  success: "mt-btn-success",
  start: "mt-btn-start",
  danger: "mt-btn-danger",
  link: "text-brand-text",
  ghost: "",
};

const VARIANT_TYPE: Record<ButtonVariant, AntdButtonProps["type"]> = {
  primary: "primary",
  ink: "default",
  secondary: "default",
  soft: "default",
  success: "primary",
  start: "primary",
  danger: "primary",
  link: "link",
  ghost: "text",
};

function antdSize(size: ButtonProps["size"]): AntdButtonProps["size"] {
  if (size === "sm" || size === "small") return "small";
  if (size === "lg" || size === "large") return "large";
  return "middle";
}

/**
 * The design-system button. antd owns behavior (focus, loading, link rendering,
 * keyboard); our variant layer owns the visual contract. Feature code must use
 * this component (or the antd compatibility export) instead of importing antd.
 */
export const Button = forwardRef<ComponentRef<typeof AntdButton>, ButtonProps>(
  function Button(
    {
      variant = "primary",
      size = "md",
      type,
      className,
      danger,
      htmlType,
      loading,
      disabled,
      ...props
    },
    ref,
  ) {
    const isNativeType = type === "button" || type === "submit" || type === "reset";
    const isLoading = Boolean(loading);
    return (
      <AntdButton
        ref={ref}
        type={isNativeType ? VARIANT_TYPE[variant] : (type ?? VARIANT_TYPE[variant])}
        htmlType={isNativeType ? type : htmlType}
        size={antdSize(size)}
        danger={danger ?? variant === "danger"}
        className={cn(
          // Ghost and link have no edge or resting shadow; they keep the radius
          // for their hover fill.
          variant === "ghost" || variant === "link"
            ? "rounded-control"
            : controlShape,
          focusRing,
          VARIANT_CLASS[variant],
          className,
        )}
        disabled={disabled || isLoading}
        loading={
          isLoading
            ? { icon: <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> }
            : false
        }
        aria-busy={isLoading || undefined}
        {...props}
      />
    );
  },
);

export default Button;
