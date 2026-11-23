import type { HTMLAttributes, ReactNode } from "react";
import { cn } from "./styles";

/**
 * Tinted pill badges (mockup 2026-11-04): "In progress", "Strong",
 * "Popular", "New", "Bestseller"… Each tone is a soft surface with its
 * readable foreground token, so every pair passes the contrast gate.
 */
export type BadgeTone =
  | "neutral"
  | "info"
  | "success"
  | "warning"
  | "danger"
  | "violet"
  | "rose"
  | "teal";

export interface BadgeProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: BadgeTone;
  /** Leading status dot in the tone colour. */
  dot?: boolean;
  icon?: ReactNode;
}

const toneClasses: Record<BadgeTone, string> = {
  neutral: "bg-muted text-muted-foreground",
  info: "bg-info-surface text-info-foreground",
  success: "bg-success-surface text-success-foreground",
  warning: "bg-warning-surface text-warning-foreground",
  danger: "bg-[color:var(--color-danger-soft)] text-[color:var(--color-danger)]",
  violet: "bg-violet-surface text-violet-foreground",
  rose: "bg-rose-surface text-[color:var(--color-rose-soft-foreground)]",
  teal: "bg-teal-surface text-[color:var(--color-teal-soft-foreground)]",
};

const dotClasses: Record<BadgeTone, string> = {
  neutral: "bg-muted-foreground",
  info: "bg-info",
  success: "bg-success",
  warning: "bg-warning",
  danger: "bg-destructive",
  violet: "bg-violet",
  rose: "bg-rose",
  teal: "bg-teal",
};

export function Badge({ tone = "neutral", dot = false, icon, className, children, ...props }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-strong whitespace-nowrap",
        toneClasses[tone],
        className,
      )}
      {...props}
    >
      {dot ? <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", dotClasses[tone])} /> : icon}
      {children}
    </span>
  );
}
