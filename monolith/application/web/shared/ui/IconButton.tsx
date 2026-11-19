"use client";

import { forwardRef, type ButtonHTMLAttributes, type ReactNode } from "react";
import { Tooltip } from "./Tooltip";
import { iconButtonClass, type IconButtonClassSize } from "./control-class";

export interface IconButtonProps extends Omit<
  ButtonHTMLAttributes<HTMLButtonElement>,
  "children"
> {
  label: string;
  icon: ReactNode;
  size?: IconButtonClassSize;
  tooltipSide?: "top" | "right" | "bottom" | "left";
}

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
          className={iconButtonClass(size, className)}
          {...props}
        >
          {icon}
        </button>
      </Tooltip>
    );
  },
);
