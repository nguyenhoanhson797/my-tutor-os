"use client";

import type { MouseEvent as ReactMouseEvent } from "react";

import { Button, cn } from "@/shared/ui";

import { firstFailedCheck, type A2UIChecks } from "./checks";
import { fire, type EventHandler } from "./event";
import { iconElement } from "./icons";
import { surfacePath } from "./links";
import type { ButtonProps as A2UIButtonProps } from "./types";

const BUTTON_VARIANT = {
  primary: "primary",
  default: "secondary",
  soft: "soft",
  borderless: "ghost",
} as const;

/**
 * `variant` maps onto the kit's four recipes; `color` overrides it where the
 * catalog only asks for a tone.
 *
 * Read-only v1 (`docs/design/81-a2ui-threat-review.md`): `href` renders an
 * anchor only when it is a same-origin path under V6 — an external link needs
 * the turn's `source_hosts`, which arrives with the validator. `submit` and
 * `copy` are refused by V10/V11, so the adapter does not implement them: there
 * is no form to submit to and a model-authored clipboard write is exactly the
 * click the review forbids. `onClick` stays; it is the one action V11 allows.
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
    icon,
    uniform,
    href,
    child,
    children,
    color,
    size = "lg",
    weight,
    pill,
  } = props;
  const failedCheck = firstFailedCheck(checks as A2UIChecks);
  const blocked = failedCheck?.severity === "error";
  const resolvedVariant =
    color === "danger" ? "danger" : color === "secondary" ? "secondary" : BUTTON_VARIANT[variant];
  const content = child ?? children ?? label ?? text;
  const link = surfacePath(href);

  const handleClick = (event: ReactMouseEvent<HTMLElement>) => {
    event.stopPropagation();
    // A local anchor navigates on its own; the surface's action still fires.
    fire(onClick as EventHandler);
  };

  return (
    <Button
      variant={resolvedVariant}
      size={size}
      block={block}
      disabled={disabled || blocked}
      loading={loading}
      type="button"
      href={link}
      title={failedCheck?.message}
      icon={iconElement(icon)}
      className={cn(uniform && "aspect-square px-0", pill === true && "rounded-full")}
      style={{ flexGrow: weight }}
      onClick={handleClick}
    >
      {content}
    </Button>
  );
}
