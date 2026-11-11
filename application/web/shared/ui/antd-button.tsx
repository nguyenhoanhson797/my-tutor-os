"use client";

import { forwardRef, type ComponentRef } from "react";
import type { ButtonProps as AntdButtonProps } from "antd";

import { Button as DesignButton, type ButtonProps, type ButtonVariant } from "./Button";
import { cn } from "./styles";

type AntdVariant = NonNullable<AntdButtonProps["variant"]>;

/**
 * Compatibility props: the design-system contract plus antd's visual aliases.
 * Feature files still spell `variant="secondary"`/`size="small"` and, rarely,
 * antd's `type`/`variant` names; both resolve to one variant.
 */
export interface CompatButtonProps
  extends Omit<AntdButtonProps, "type" | "size" | "variant"> {
  variant?: ButtonVariant | AntdVariant;
  size?: ButtonProps["size"];
  type?: AntdButtonProps["type"] | "button" | "submit" | "reset";
}

const ANTD_VARIANTS: Record<AntdVariant, ButtonVariant> = {
  outlined: "secondary",
  dashed: "secondary",
  solid: "primary",
  filled: "soft",
  text: "ghost",
  link: "link",
};

const ANTD_TYPES: Partial<Record<NonNullable<AntdButtonProps["type"]>, ButtonVariant>> = {
  primary: "primary",
  dashed: "secondary",
  text: "ghost",
  link: "link",
};

function isNativeType(
  type: CompatButtonProps["type"],
): type is "button" | "submit" | "reset" {
  return type === "button" || type === "submit" || type === "reset";
}

function resolveVariant(
  variant: CompatButtonProps["variant"],
  type: CompatButtonProps["type"],
): ButtonVariant {
  if (variant) {
    return variant in ANTD_VARIANTS
      ? ANTD_VARIANTS[variant as AntdVariant]
      : (variant as ButtonVariant);
  }
  if (isNativeType(type) || type === undefined) return "secondary";
  return ANTD_TYPES[type] ?? "secondary";
}

/**
 * Compatibility bridge for feature files that import antd's Button.
 *
 * It maps antd's visual `type` and `variant` onto the design-system variants,
 * so every button in the app uses one visual contract. `text` becomes `ghost`,
 * `link` stays `link`, `dashed` keeps its dashed edge, and the native values
 * (`button`/`submit`/`reset`) keep their form behaviour.
 */
export const Button = forwardRef<
  ComponentRef<typeof DesignButton>,
  CompatButtonProps
>(function Button({ type, variant, className, ...props }, ref) {
  const designVariant = resolveVariant(variant, type);
  const dashed = type === "dashed" || variant === "dashed";
  return (
    <DesignButton
      ref={ref}
      variant={designVariant}
      type={isNativeType(type) ? type : undefined}
      className={dashed ? cn("border-dashed", className) : className}
      {...props}
    />
  );
});

export default Button;
