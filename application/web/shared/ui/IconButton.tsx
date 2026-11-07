"use client";

import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Tooltip } from "./Tooltip";
import { cn, focusRing } from "./styles";

export interface IconButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "children"
> {
  label: string;
  icon: ReactNode;
  size?: "sm" | "md" | "lg";
  tooltipSide?: "top" | "right" | "bottom" | "left";
}

const sizes = {
  sm: "h-8 w-8",
  md: "h-10 w-10",
  lg: "h-12 w-12",
};

export const IconButton = forwardRef<HTMLButtonElement, IconButtonProps>(
  function IconButton(
    {
      label,
      icon,
      size = "md",
      tooltipSide = "bottom",
      className,
      type = "button",
      ...props
    },
    ref,
  ) {
    return (
      <Tooltip label={label} side={tooltipSide}>
        <button
          ref={ref}
          type={type}
          aria-label={label}
          className={cn(
            "inline-flex shrink-0 items-center justify-center rounded-control text-muted-foreground transition-colors duration-[var(--motion-fast)] hover:bg-muted hover:text-foreground",
            focusRing,
            "disabled:pointer-events-none disabled:opacity-45",
            sizes[size],
            className,
          )}
          {...props}
        >
          {icon}
        </button>
      </Tooltip>
    );
  },
);
