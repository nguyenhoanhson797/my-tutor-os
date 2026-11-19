import { forwardRef, type ComponentPropsWithoutRef, type ReactNode } from "react";

import { cn } from "./styles";
import { Heading, Inline, Stack, Text } from "./layout";

export interface PageHeaderProps extends Omit<ComponentPropsWithoutRef<"header">, "title"> {
  eyebrow?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  actions?: ReactNode;
  /** Inline content beside the title (counts, status chips, back links). */
  meta?: ReactNode;
  /** Visual title level; the semantic heading level follows it. */
  level?: 1 | 2;
  titleId?: string;
  /** Optional guided-tour hook rendered as `data-tour`. */
  tour?: string;
}

/** The standard page intro: optional eyebrow, title, description and actions. */
export function PageHeader({
  eyebrow,
  title,
  description,
  icon,
  actions,
  meta,
  level = 1,
  titleId,
  tour,
  className,
  ...props
}: PageHeaderProps) {
  return (
    <header
      className={cn(
        "flex flex-col gap-4 pb-5 sm:flex-row sm:items-end sm:justify-between",
        className,
      )}
      {...props}
    >
      <div className="flex min-w-0 items-start gap-3">
        {icon}
        <Stack gap={1} className="min-w-0">
          {eyebrow ? (
            <Text size="caption" tone="brand" weight="semibold" className="uppercase tracking-wide">
              {eyebrow}
            </Text>
          ) : null}
          <div className="flex flex-wrap items-center gap-2.5">
            <Heading
              level={level}
              size={level === 1 ? "2xl" : "base"}
              id={titleId}
              data-tour={tour}
              className="break-words"
            >
              {title}
            </Heading>
            {meta}
          </div>
          {description ? (
            <Text size="sm" tone="muted" className="max-w-2xl">
              {description}
            </Text>
          ) : null}
        </Stack>
      </div>
      {actions ? <Inline gap={2} className="shrink-0">{actions}</Inline> : null}
    </header>
  );
}

export interface PageContainerProps extends ComponentPropsWithoutRef<"div"> {
  /**
   * `form` keeps the shared page edge but caps the content at reading width,
   * for single-column form pages. `feature` is the 1180px feature-page beam
   * used by settings and other full-screen consoles.
   */
  width?: "full" | "form" | "feature";
  /** Vertical rhythm; the shell owns horizontal padding. */
  spacing?: "none" | "page" | "toolbar";
}

/**
 * The frame every product page sits in. It owns only the width and optional
 * vertical rhythm: the app shell already pads the scroll area, so adding
 * horizontal padding here would move the page's left edge away from its
 * neighbours.
 */
export const PageContainer = forwardRef<HTMLDivElement, PageContainerProps>(
  function PageContainer(
    { width = "full", spacing = "none", className, children, ...props },
    ref,
  ) {
    const widthClass =
      width === "feature" ? "max-w-content-feature" : "max-w-content-narrow";
    const spacingClass =
      spacing === "page" ? "py-7 lg:py-9" : spacing === "toolbar" ? "py-3" : "";
    return (
      <div
        ref={ref}
        className={cn("mx-auto w-full min-w-0", widthClass, spacingClass, className)}
        {...props}
      >
        {width === "form" ? <div className="max-w-reading">{children}</div> : children}
      </div>
    );
  },
);

export interface SectionHeaderProps extends Omit<ComponentPropsWithoutRef<"div">, "title"> {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
}

/** The header inside a card or section. */
export function SectionHeader({
  icon,
  title,
  description,
  action,
  className,
  ...props
}: SectionHeaderProps) {
  return (
    <div className={cn("flex items-start justify-between gap-3", className)} {...props}>
      <div className="flex min-w-0 items-start gap-2.5">
        {icon}
        <div className="min-w-0">
          <Heading level={3} size="base" className="truncate">
            {title}
          </Heading>
          {description ? (
            <Text size="xs" tone="muted" className="mt-0.5">
              {description}
            </Text>
          ) : null}
        </div>
      </div>
      {action ? <div className="shrink-0">{action}</div> : null}
    </div>
  );
}

export interface CardGridProps extends ComponentPropsWithoutRef<"div"> {
  columns?: 2 | 3 | 4;
}

/** Standard responsive card grid; marketplace uses 4-up at xl. */
export function CardGrid({ columns = 3, className, ...props }: CardGridProps) {
  const cols =
    columns === 4
      ? "grid-cols-1 sm:grid-cols-2 xl:grid-cols-4"
      : columns === 3
        ? "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3"
        : "grid-cols-1 sm:grid-cols-2";
  return <div className={cn("grid gap-5", cols, className)} {...props} />;
}

/** Side rail used by the dashboard and marketplace shells. */
export function Rail({ className, ...props }: ComponentPropsWithoutRef<"aside">) {
  return (
    <aside
      className={cn("w-full space-y-5 xl:w-[var(--layout-rail-width)] xl:shrink-0", className)}
      {...props}
    />
  );
}

export interface SettingsSectionProps {
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}

export function SettingsSection({
  title,
  description,
  action,
  children,
  className,
}: SettingsSectionProps) {
  return (
    <section className={cn("rounded-card border border-border bg-card shadow-card", className)}>
      <div className="flex items-start justify-between gap-4 border-b border-border px-5 py-4">
        <div className="min-w-0">
          <Heading level={2} size="base">
            {title}
          </Heading>
          {description ? (
            <Text size="xs" tone="muted" className="mt-1">
              {description}
            </Text>
          ) : null}
        </div>
        {action}
      </div>
      <div className="px-5 py-4">{children}</div>
    </section>
  );
}

export interface SettingsRowProps {
  title: ReactNode;
  description?: ReactNode;
  control?: ReactNode;
  className?: string;
}

export function SettingsRow({ title, description, control, className }: SettingsRowProps) {
  return (
    <div
      className={cn(
        "flex flex-col gap-3 border-b border-border/60 py-3.5 last:border-b-0 sm:flex-row sm:items-center sm:justify-between",
        className,
      )}
    >
      <div className="min-w-0">
        <Text size="sm" weight="medium">
          {title}
        </Text>
        {description ? (
          <Text size="xs" tone="muted" className="mt-0.5">
            {description}
          </Text>
        ) : null}
      </div>
      {control ? <div className="shrink-0">{control}</div> : null}
    </div>
  );
}
