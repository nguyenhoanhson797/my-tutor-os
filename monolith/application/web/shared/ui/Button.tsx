"use client";

import {
  forwardRef,
  type AnchorHTMLAttributes,
  type ButtonHTMLAttributes,
  type MouseEventHandler,
  type ReactNode,
  type Ref,
} from "react";
import { Loader2 } from "lucide-react";

import { buttonClass, type ButtonClassSize } from "./control-class";

export type ButtonVariant =
  | "primary"
  | "ink"
  | "secondary"
  | "soft"
  | "success"
  | "start"
  | "danger"
  | "danger-soft"
  | "danger-text"
  | "outline"
  | "ghost"
  | "link";
export type ButtonSize = "sm" | "md" | "lg";

type NativeButtonType = "button" | "submit" | "reset";
/** antd's visual types are still accepted at the compatibility boundary. */
type ButtonVisualType = "primary" | "default" | "dashed" | "text" | "link";

export interface ButtonProps
  extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, "type" | "children" | "onClick"> {
  children?: ReactNode;
  variant?: ButtonVariant;
  size?: ButtonSize | "small" | "middle" | "large";
  /**
   * A visual type selects the matching variant when `variant` is omitted. A native type
   * ("button", "submit", "reset") controls form behaviour instead, exactly like `htmlType`.
   */
  type?: ButtonVisualType | NativeButtonType;
  htmlType?: NativeButtonType;
  /** Renders an anchor when present; the same recipe applies. */
  href?: string;
  target?: AnchorHTMLAttributes<HTMLAnchorElement>["target"];
  rel?: string;
  download?: boolean | string;
  /** Fills the available width. */
  block?: boolean;
  icon?: ReactNode;
  loading?: boolean;
  danger?: boolean;
  ghost?: boolean;
  onClick?: MouseEventHandler<HTMLElement>;
}

function variantFor(
  type: ButtonProps["type"],
  danger: boolean | undefined,
  ghost: boolean | undefined,
): ButtonVariant {
  if (ghost) return danger ? "danger-text" : "ghost";
  if (danger) {
    return type === "text" || type === "link" ? "danger-text" : "danger";
  }
  switch (type) {
    case "primary":
      return "primary";
    case "default":
    case "dashed":
      return "secondary";
    case "text":
      return "ghost";
    case "link":
      return "link";
    case "button":
      return "secondary";
    case "submit":
    case "reset":
      return "primary";
    default:
      // The kit's own default is the product's primary action, as the design gallery shows.
      return "primary";
  }
}

function kitSize(size: ButtonProps["size"]): ButtonClassSize {
  if (size === "sm" || size === "small") return "sm";
  if (size === "lg" || size === "large") return "lg";
  return "md";
}

function nativeHtmlType(
  type: ButtonProps["type"],
  htmlType: ButtonProps["htmlType"],
): NativeButtonType {
  if (type === "button" || type === "submit" || type === "reset") return type;
  return htmlType ?? "button";
}

/**
 * The only button component. It renders a native button or anchor with `buttonClass`, so the
 * product recipe owns every visual state and no vendor stylesheet can override it on a different
 * route. The compatibility export in `@/shared/ui/antd` maps antd's type/size API onto this
 * component.
 */
export const Button = forwardRef<HTMLButtonElement | HTMLAnchorElement, ButtonProps>(
  function Button(
    {
      variant,
      size = "md",
      type,
      htmlType,
      className,
      danger,
      ghost,
      block,
      icon,
      loading,
      disabled,
      children,
      href,
      target,
      rel,
      download,
      onClick,
      ...props
    },
    ref,
  ) {
    const resolvedVariant = variant ?? variantFor(type, danger, ghost);
    const isLoading = Boolean(loading);
    const isDisabled = Boolean(disabled || isLoading);
    const classes = buttonClass(
      { variant: resolvedVariant, size: kitSize(size) },
      block && "w-full",
      className,
    );
    const content = (
      <>
        {isLoading ? (
          <Loader2 aria-hidden className="h-4 w-4 animate-spin" />
        ) : (
          icon
        )}
        {children}
      </>
    );

    if (href !== undefined) {
      return (
        <a
          {...(props as AnchorHTMLAttributes<HTMLAnchorElement>)}
          ref={ref as Ref<HTMLAnchorElement>}
          href={isDisabled ? undefined : href}
          target={target}
          rel={rel}
          download={download}
          role={isDisabled ? "link" : undefined}
          aria-disabled={isDisabled || undefined}
          aria-busy={isLoading || undefined}
          tabIndex={isDisabled ? -1 : props.tabIndex}
          className={classes}
          onClick={isDisabled ? undefined : onClick}
        >
          {content}
        </a>
      );
    }

    return (
      <button
        {...props}
        ref={ref as Ref<HTMLButtonElement>}
        type={nativeHtmlType(type, htmlType)}
        disabled={isDisabled}
        aria-busy={isLoading || undefined}
        className={classes}
        onClick={onClick}
      >
        {content}
      </button>
    );
  },
);

export default Button;
