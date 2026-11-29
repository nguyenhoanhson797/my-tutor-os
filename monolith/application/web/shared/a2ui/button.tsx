"use client";

import { useState, type MouseEvent as ReactMouseEvent } from "react";
import { Check } from "lucide-react";

import { Button, cn } from "@/shared/ui";

import { firstFailedCheck, type A2UIChecks } from "./checks";
import { fire, type EventHandler } from "./event";
import { iconElement } from "./icons";
import type { ButtonProps as A2UIButtonProps } from "./types";

const BUTTON_VARIANT = {
  primary: "primary",
  default: "secondary",
  soft: "soft",
  borderless: "ghost",
} as const;

/**
 * `variant` maps onto the kit's four recipes; `color` overrides it where the
 * catalog only asks for a tone. `href`, `copy` and `submit` are behaviours of
 * the button itself, so they are handled here rather than by the surface.
 */
export function A2UIButton(props: A2UIButtonProps) {
  const {
    label,
    onClick,
    checks,
    text,
    variant = "default",
    block,
    disabled,
    loading,
    submit,
    icon,
    uniform,
    href,
    copy,
    child,
    children,
    color,
    size = "lg",
    weight,
    pill,
  } = props;
  const [copied, setCopied] = useState(false);
  const failedCheck = firstFailedCheck(checks as A2UIChecks);
  const blocked = failedCheck?.severity === "error";
  const resolvedVariant =
    color === "danger" ? "danger" : color === "secondary" ? "secondary" : BUTTON_VARIANT[variant];
  const content = child ?? children ?? label ?? text;

  const handleClick = (event: ReactMouseEvent<HTMLElement>) => {
    event.stopPropagation();
    if (submit && event.currentTarget.closest("form")) return;
    if (href) {
      window.open(href, "_blank", "noopener,noreferrer");
      return;
    }
    if (copy) {
      void navigator.clipboard
        ?.writeText(copy)
        .then(() => setCopied(true))
        .catch(() => {});
      return;
    }
    fire(onClick as EventHandler);
  };

  return (
    <Button
      variant={resolvedVariant}
      size={size}
      block={block}
      disabled={disabled || blocked}
      loading={loading}
      type={submit ? "submit" : "button"}
      href={href}
      target={href ? "_blank" : undefined}
      rel={href ? "noopener noreferrer" : undefined}
      title={failedCheck?.message}
      icon={copied ? <Check aria-hidden size={16} /> : iconElement(icon)}
      className={cn(uniform && "aspect-square px-0", pill === true && "rounded-full")}
      style={{ flexGrow: weight }}
      onClick={handleClick}
    >
      {content}
    </Button>
  );
}
