import type { HTMLAttributes, ReactNode } from "react";
import { Badge } from "./Badge";
import { cn } from "./styles";

export type StatusTone = "neutral" | "info" | "success" | "warning" | "danger";

export interface StatusChipProps extends HTMLAttributes<HTMLSpanElement> {
  tone?: StatusTone;
  icon?: ReactNode;
}

/**
 * Compact status label. It shares Badge's tone table so status colours have a
 * single source; the chip keeps its denser min-height and label type.
 */
export function StatusChip({
  tone = "neutral",
  icon,
  children,
  className,
  ...props
}: StatusChipProps) {
  return (
    <Badge
      tone={tone}
      icon={icon}
      className={cn(
        "min-h-6 py-1 text-xs font-label leading-none",
        className,
      )}
      {...props}
    >
      {children}
    </Badge>
  );
}
