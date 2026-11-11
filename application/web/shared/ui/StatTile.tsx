import type { HTMLAttributes, ReactNode } from "react";
import { TrendingDown, TrendingUp } from "lucide-react";
import { cn } from "./styles";
import { IconChip, type IconChipTone } from "./IconChip";

/**
 * Analytics stat tile (mockup 2026-11-04): tinted icon chip, big value,
 * muted label, optional delta ("↑ +32%") in success or destructive.
 */
export interface StatTileProps extends HTMLAttributes<HTMLDivElement> {
  icon: ReactNode;
  iconTone?: IconChipTone;
  value: ReactNode;
  label: ReactNode;
  /** e.g. "+32%" — renders with an up/down arrow in the matching tone. */
  delta?: string;
  deltaDirection?: "up" | "down";
}

export function StatTile({ icon, iconTone = "info", value, label, delta, deltaDirection = "up", className, ...props }: StatTileProps) {
  return (
    <div
      className={cn(
        "flex items-center gap-3.5 rounded-card border border-border bg-card p-panel shadow-card",
        className,
      )}
      {...props}
    >
      <IconChip tone={iconTone}>{icon}</IconChip>
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <span className="text-2xl font-heading tracking-tight text-foreground">{value}</span>
          {delta ? (
            <span
              className={cn(
                "inline-flex items-center gap-0.5 text-xs font-strong",
                deltaDirection === "up" ? "text-success" : "text-destructive",
              )}
            >
              {deltaDirection === "up" ? (
                <TrendingUp size={13} aria-hidden />
              ) : (
                <TrendingDown size={13} aria-hidden />
              )}
              {delta}
            </span>
          ) : null}
        </div>
        <div className="line-clamp-2 break-words text-sm text-muted-foreground">{label}</div>
      </div>
    </div>
  );
}
