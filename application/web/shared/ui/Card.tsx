import type { ButtonHTMLAttributes, HTMLAttributes, ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { cn, panelChrome } from "./styles";

/**
 * The single card recipe for the product: surface fill, the theme's card radius,
 * panel border and resting shadow. Shape comes from the active theme, so a
 * theme changes every card without any feature code changing.
 */
export type CardProps = HTMLAttributes<HTMLDivElement> & {
  /** Hover elevation for clickable cards (course cards, quick actions). */
  interactive?: boolean;
};

export function Card({ className, interactive = false, ...props }: CardProps) {
  return (
    <div
      className={cn(
        panelChrome,
        "bg-card shadow-card",
        interactive &&
          "transition-shadow duration-[var(--motion-base)] hover:shadow-raised",
        className,
      )}
      {...props}
    />
  );
}

export type CardHeaderProps = HTMLAttributes<HTMLDivElement> & {
  /** Optional tinted icon chip rendered before the title. */
  icon?: ReactNode;
  title: ReactNode;
  /** Right-aligned action; a plain link or button ("View full plan →"). */
  action?: ReactNode;
};

export function CardHeader({ icon, title, action, className, ...props }: CardHeaderProps) {
  return (
    <div className={cn("flex items-center justify-between gap-3", className)} {...props}>
      <div className="flex min-w-0 items-center gap-2.5">
        {icon}
        <h3 className="truncate text-base font-heading text-foreground">{title}</h3>
      </div>
      {action}
    </div>
  );
}

export type CardActionLinkProps = ButtonHTMLAttributes<HTMLAnchorElement> & {
  href?: string;
  children: ReactNode;
  withChevron?: boolean;
};

/** The mockup's "View all →" style link used in card headers. */
export function CardActionLink({ href, children, withChevron = true, className, ...props }: CardActionLinkProps) {
  return (
    <a
      href={href}
      className={cn(
        "inline-flex shrink-0 items-center gap-1 text-sm font-label text-brand-text hover:underline",
        className,
      )}
      {...props}
    >
      {children}
      {withChevron ? <ChevronRight size={16} aria-hidden /> : null}
    </a>
  );
}
