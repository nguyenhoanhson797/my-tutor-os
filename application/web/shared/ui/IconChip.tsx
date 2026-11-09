import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "./styles";

/**
 * Tinted icon squares (mockup 2026-11-04): the 36-40px rounded chips behind
 * lucide icons in card headers, lesson rows, quick actions and collections.
 */
export type IconChipTone = "neutral" | "info" | "success" | "warning" | "violet" | "rose" | "teal";

export interface IconChipProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: IconChipTone;
  size?: "sm" | "md" | "lg";
  /**
   * Solid saturated fill with a glyph in the fill's readable foreground (the
   * mockup's Content Blocks and collections rail). Default is the quiet tinted chip.
   */
  filled?: boolean;
  children: ReactNode;
}

const toneClasses: Record<IconChipTone, string> = {
  neutral: "bg-muted text-muted-foreground",
  info: "bg-info-surface text-info",
  success: "bg-success-surface text-success",
  warning: "bg-warning-surface text-warning",
  violet: "bg-violet-surface text-violet",
  rose: "bg-rose-surface text-[color:var(--color-rose-soft-foreground)]",
  teal: "bg-teal-surface text-[color:var(--color-teal-soft-foreground)]",
};

// Each glyph uses the foreground role of its own fill (see the theme's *Foreground roles).
const filledToneClasses: Record<IconChipTone, string> = {
  neutral: "bg-[var(--color-text-muted)] text-[color:var(--color-text-muted-foreground)]",
  info: "bg-[var(--color-brand)] text-[color:var(--color-brand-foreground)]",
  success: "bg-[var(--color-success)] text-[color:var(--color-success-foreground)]",
  warning: "bg-[var(--color-star)] text-[color:var(--color-star-foreground)]",
  violet: "bg-[var(--color-violet)] text-[color:var(--color-violet-foreground)]",
  rose: "bg-[var(--color-rose)] text-[color:var(--color-rose-foreground)]",
  teal: "bg-[var(--color-teal)] text-[color:var(--color-teal-foreground)]",
};

const sizeClasses = {
  sm: "size-avatar-sm rounded-control [&>svg]:size-icon-xs",
  md: "size-avatar-lg rounded-control [&>svg]:size-icon-sm",
  lg: "size-avatar-2xl rounded-card [&>svg]:size-icon-md",
};

export function IconChip({ tone = "info", size = "md", filled = false, className, children, ...props }: IconChipProps) {
  return (
    <span
      aria-hidden
      className={cn(
        "inline-flex shrink-0 items-center justify-center",
        filled ? filledToneClasses[tone] : toneClasses[tone],
        sizeClasses[size],
        className,
      )}
      {...props}
    >
      {children}
    </span>
  );
}
