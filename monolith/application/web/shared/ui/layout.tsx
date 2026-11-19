import type { ComponentPropsWithoutRef, ElementType, ReactNode } from "react";

import { cn } from "./styles";

type Space = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 8 | 10 | 12;

const GAP: Record<Space, string> = {
  0: "gap-0",
  1: "gap-1",
  2: "gap-2",
  3: "gap-3",
  4: "gap-4",
  5: "gap-5",
  6: "gap-6",
  8: "gap-8",
  10: "gap-10",
  12: "gap-12",
};

const PAD: Record<Space, string> = {
  0: "p-0",
  1: "p-1",
  2: "p-2",
  3: "p-3",
  4: "p-4",
  5: "p-5",
  6: "p-6",
  8: "p-8",
  10: "p-10",
  12: "p-12",
};

const ALIGN = {
  start: "items-start",
  center: "items-center",
  end: "items-end",
  stretch: "items-stretch",
} as const;

const JUSTIFY = {
  start: "justify-start",
  center: "justify-center",
  end: "justify-end",
  between: "justify-between",
} as const;

type DivProps = ComponentPropsWithoutRef<"div">;

export interface StackProps extends DivProps {
  as?: ElementType;
  gap?: Space;
  align?: keyof typeof ALIGN;
  justify?: keyof typeof JUSTIFY;
}

/** Vertical rhythm primitive. */
export function Stack({
  as: Tag = "div",
  gap = 4,
  align,
  justify,
  className,
  ...props
}: StackProps) {
  return (
    <Tag
      className={cn(
        "flex flex-col",
        GAP[gap],
        align && ALIGN[align],
        justify && JUSTIFY[justify],
        className,
      )}
      {...props}
    />
  );
}

export interface InlineProps extends StackProps {
  wrap?: boolean;
}

/** Horizontal group with optional wrapping. */
export function Inline({
  as: Tag = "div",
  gap = 2,
  align = "center",
  justify,
  wrap = false,
  className,
  ...props
}: InlineProps) {
  return (
    <Tag
      className={cn(
        "flex flex-row",
        GAP[gap],
        ALIGN[align],
        justify && JUSTIFY[justify],
        wrap && "flex-wrap",
        className,
      )}
      {...props}
    />
  );
}

const COLS = {
  1: "grid-cols-1",
  2: "grid-cols-1 sm:grid-cols-2",
  3: "grid-cols-1 sm:grid-cols-2 lg:grid-cols-3",
  4: "grid-cols-1 sm:grid-cols-2 xl:grid-cols-4",
  5: "grid-cols-2 md:grid-cols-3 xl:grid-cols-5",
} as const;

export interface GridProps extends DivProps {
  columns?: keyof typeof COLS;
  gap?: Space;
}

export function Grid({ columns = 1, gap = 4, className, ...props }: GridProps) {
  return <div className={cn("grid", COLS[columns], GAP[gap], className)} {...props} />;
}

const TEXT_SIZE = {
  micro: "text-micro",
  caption: "text-caption",
  xs: "text-xs",
  sm: "text-sm",
  base: "text-base",
  lg: "text-lg",
  xl: "text-xl",
  "2xl": "text-2xl",
  "3xl": "text-3xl",
} as const;

const TEXT_TONE = {
  default: "text-foreground",
  muted: "text-muted-foreground",
  subtle: "text-[color:var(--color-text-subtle)]",
  inverse: "text-[color:var(--color-text-inverse)]",
  brand: "text-brand-text",
  success: "text-success",
  warning: "text-warning",
  danger: "text-destructive",
} as const;

const TEXT_WEIGHT = {
  regular: "font-normal",
  medium: "font-label",
  semibold: "font-strong",
  bold: "font-heading",
  extrabold: "font-heading",
} as const;

export interface TextProps extends ComponentPropsWithoutRef<"p"> {
  as?: ElementType;
  size?: keyof typeof TEXT_SIZE;
  tone?: keyof typeof TEXT_TONE;
  weight?: keyof typeof TEXT_WEIGHT;
  truncate?: boolean;
}

/** Body copy with a token-bound size/tone/weight. */
export function Text({
  as: Tag = "p",
  size = "sm",
  tone = "default",
  weight,
  truncate,
  className,
  ...props
}: TextProps) {
  return (
    <Tag
      className={cn(
        TEXT_SIZE[size],
        TEXT_TONE[tone],
        weight && TEXT_WEIGHT[weight],
        truncate && "truncate",
        className,
      )}
      {...props}
    />
  );
}

const HEADING_SIZE = {
  "4xl": "text-display",
  "3xl": "text-heading-1",
  "2xl": "text-heading-2",
  xl: "text-heading-3",
  lg: "text-heading-4",
  base: "text-base font-strong",
} as const;

export interface HeadingProps
  extends Omit<ComponentPropsWithoutRef<"h2">, "children"> {
  as?: ElementType;
  level?: 1 | 2 | 3 | 4;
  size?: keyof typeof HEADING_SIZE;
  children?: ReactNode;
}

/** Semantic heading with a decoupled visual size. */
export function Heading({
  as,
  level = 2,
  size,
  className,
  ...props
}: HeadingProps) {
  const Tag = as ?? (`h${level}` as ElementType);
  const visual = size ?? (level === 1 ? "3xl" : level === 2 ? "xl" : "base");
  return <Tag className={cn(HEADING_SIZE[visual], "text-foreground", className)} {...props} />;
}

const SURFACE = {
  canvas: "bg-[var(--color-canvas)]",
  card: "bg-card",
  raised: "bg-[var(--color-surface-raised)]",
  muted: "bg-muted",
  subtle: "bg-[var(--color-surface-subtle)]",
  inverse: "bg-[var(--color-surface-inverse)] text-[color:var(--color-text-inverse)]",
  "brand-soft": "bg-accent",
} as const;

const RADIUS = {
  sm: "rounded-sm",
  md: "rounded-md",
  lg: "rounded-lg",
  xl: "rounded-xl",
  card: "rounded-card",
} as const;

export interface SurfaceProps extends DivProps {
  as?: ElementType;
  variant?: keyof typeof SURFACE;
  border?: boolean;
  shadow?: "none" | "card" | "raised";
  radius?: "none" | "sm" | "md" | "lg" | "xl" | "card";
  padding?: Space;
}

/** Token-bound surface. The base for cards, rails and panels. */
export function Surface({
  as: Tag = "div",
  variant = "card",
  border = false,
  shadow = "none",
  radius = "card",
  padding,
  className,
  ...props
}: SurfaceProps) {
  return (
    <Tag
      className={cn(
        SURFACE[variant],
        border && "border-panel",
        shadow === "card" && "shadow-card",
        shadow === "raised" && "shadow-raised",
        radius !== "none" && RADIUS[radius],
        padding !== undefined && PAD[padding],
        className,
      )}
      {...props}
    />
  );
}

export function Divider({
  className,
  ...props
}: ComponentPropsWithoutRef<"hr">) {
  return <hr className={cn("border-0 border-t border-border", className)} {...props} />;
}

export function VisuallyHidden({ className, ...props }: DivProps) {
  return <div className={cn("sr-only", className)} {...props} />;
}

export { GAP, PAD };
