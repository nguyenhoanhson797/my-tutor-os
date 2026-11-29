import { forwardRef, type ButtonHTMLAttributes, type HTMLAttributes, type ReactNode } from "react";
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

export const Card = forwardRef<HTMLDivElement, CardProps>(function Card(
  { className, interactive = false, ...props },
  ref,
) {
  return (
    <div
      ref={ref}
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
});

export type CardHeaderProps = HTMLAttributes<HTMLDivElement> & {
  /** Optional tinted icon chip rendered before the title. */
  icon?: ReactNode;
  title: ReactNode;
  /** Heading level of the title. Defaults to 3, a card under a page section; use 2 for a card directly under the page title. */
  level?: 2 | 3;
  /** Right-aligned action; a plain link or button ("View full plan →"). */
  action?: ReactNode;
};

export function CardHeader({ icon, title, level = 3, action, className, ...props }: CardHeaderProps) {
  const Heading = level === 2 ? "h2" : "h3";
  return (
    <div className={cn("flex items-center justify-between gap-3", className)} {...props}>
      <div className="flex min-w-0 items-center gap-2.5">
        {icon}
        <Heading className="truncate text-base font-heading text-foreground">{title}</Heading>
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
