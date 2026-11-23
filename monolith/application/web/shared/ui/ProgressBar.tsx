import type { HTMLAttributes } from "react";
import { cn } from "./styles";

/**
 * Rounded progress track (mockup 2026-11-04): h-2 pill with a tone fill.
 * Used by continue-learning, knowledge snapshot, goals and course cards.
 */
export type ProgressTone = "primary" | "success" | "warning" | "violet" | "rose" | "teal" | "ink";

export interface ProgressBarProps extends HTMLAttributes<HTMLDivElement> {
  /** 0-100. Values outside the range clamp. */
  value: number;
  tone?: ProgressTone;
  size?: "sm" | "md";
  /** Accessible label; also used as the visible % fallback title. */
  label?: string;
}

const fillClasses: Record<ProgressTone, string> = {
  primary: "bg-primary",
  success: "bg-success",
  warning: "bg-warning",
  violet: "bg-violet",
  rose: "bg-rose",
  teal: "bg-teal",
  ink: "bg-ink",
};

export function ProgressBar({ value, tone = "primary", size = "md", label, className, ...props }: ProgressBarProps) {
  const clamped = Math.max(0, Math.min(100, value));
  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
      aria-label={label}
      className={cn("w-full overflow-hidden rounded-full bg-muted", size === "md" ? "h-2" : "h-1.5", className)}
      {...props}
    >
      <div
        className={cn("h-full rounded-full transition-[width] duration-[var(--motion-slow)]", fillClasses[tone])}
        style={{ width: `${clamped}%` }}
      />
    </div>
  );
}
