import type { ReactNode } from "react";
import { BrandLogo } from "./BrandLogo";
import { cn } from "./styles";

export interface EmptyStateProps {
  title: string;
  description?: string;
  icon?: ReactNode;
  /** Show the MyTutorOS symbol instead of an icon chip. */
  brand?: boolean;
  action?: ReactNode;
  compact?: boolean;
  className?: string;
}

export function EmptyState({
  title,
  description,
  icon,
  brand = false,
  action,
  compact = false,
  className,
}: EmptyStateProps) {
  return (
    <section
      className={cn(
        "flex flex-col items-center justify-center text-center",
        compact ? "gap-2 px-4 py-6" : "gap-3 px-6 py-12",
        className,
      )}
    >
      {brand ? (
        <BrandLogo variant="symbol" height={compact ? 36 : 48} decorative />
      ) : icon ? (
        <div className="flex size-avatar-2xl items-center justify-center rounded-card bg-muted text-muted-foreground">
          {icon}
        </div>
      ) : null}
      <div>
        <h3 className="text-sm font-strong text-foreground">{title}</h3>
        {description ? (
          <p className="mt-1 max-w-sm text-sm leading-5 text-muted-foreground">
            {description}
          </p>
        ) : null}
      </div>
      {action ? <div className="mt-1">{action}</div> : null}
    </section>
  );
}
