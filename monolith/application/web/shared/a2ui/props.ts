import type { CSSProperties } from "react";

import { cn } from "@/shared/ui";

import type { A2UIRadius } from "./types";

/**
 * Prop translation for the A2UI overrides.
 *
 * The catalog's props are model-authored values: a number is a pixel size, or
 * a 4px step for spacing, and a colour is either one of the catalog's role
 * names or a CSS colour. Nothing here is a design value the app chose; every
 * value either lands on a token utility or is passed through as the model's
 * own inline style, which is why this module is the one place allowed to build
 * a style from a number (AGENTS.md rule 2, dynamic values only).
 */

export type A2UILength = number | string | undefined;

export type A2UIColorToken =
  | "default"
  | "prose"
  | "primary"
  | "emphasis"
  | "secondary"
  | "tertiary"
  | "success"
  | "info"
  | "warning"
  | "caution"
  | "danger"
  | "discovery";

const TONE_CLASS: Record<A2UIColorToken, string> = {
  default: "text-foreground",
  prose: "text-foreground",
  primary: "text-brand-text",
  emphasis: "text-foreground",
  secondary: "text-muted-foreground",
  tertiary: "text-[color:var(--color-text-subtle)]",
  success: "text-success",
  info: "text-info",
  warning: "text-warning",
  caution: "text-warning",
  danger: "text-destructive",
  discovery: "text-violet",
};

const BACKGROUND_CLASS: Record<string, string> = {
  surface: "bg-card",
  "surface-secondary": "bg-muted",
  "surface-elevated": "bg-[var(--color-surface-raised)]",
  panel: "bg-card",
  info: "bg-info-surface",
  success: "bg-success-surface",
  warning: "bg-warning-surface",
  caution: "bg-warning-surface",
  danger: "bg-[color:var(--color-danger-soft)]",
  discovery: "bg-violet-surface",
  transparent: "bg-transparent",
};

const BORDER_COLOR_CLASS: Record<string, string> = {
  default: "border-[color:var(--color-border)]",
  subtle: "border-[color:var(--color-border-subtle)]",
  strong: "border-[color:var(--color-border-strong)]",
  info: "border-[color:var(--color-info)]",
  warning: "border-[color:var(--color-warning)]",
  caution: "border-[color:var(--color-warning)]",
  success: "border-[color:var(--color-success)]",
  danger: "border-[color:var(--color-destructive)]",
  discovery: "border-[color:var(--color-violet)]",
};

const HIGHLIGHT_CLASS: Record<string, string> = {
  green: "bg-success-surface",
  orange: "bg-warning-surface",
  pink: "bg-rose-surface",
};

// The catalog's size names compress onto the theme's radius roles, so the
// active theme owns the corner; arbitrary string and number radii still pass
// through to `radiusStyle`.
const RADIUS_CLASS: Record<string, string> = {
  "2xs": "rounded-chip",
  xs: "rounded-chip",
  sm: "rounded-chip",
  md: "rounded-control",
  lg: "rounded-control",
  xl: "rounded-card",
  "2xl": "rounded-card",
  "3xl": "rounded-panel",
  "4xl": "rounded-panel",
  full: "rounded-full",
};

const WEIGHT_CLASS = {
  normal: "font-normal",
  medium: "font-label",
  semibold: "font-strong",
  bold: "font-heading",
} as const;

/** A size number is pixels; a string is a CSS length. */
export function lengthStyle(value: A2UILength): string | undefined {
  if (value === undefined) return undefined;
  return typeof value === "number" ? `${value}px` : value;
}

/** A spacing number is a 4px step, per the catalog. */
export function spaceStyle(value: A2UILength): string | undefined {
  if (value === undefined) return undefined;
  return typeof value === "number" ? `${value * 4}px` : value;
}

export function toneClass(color: string | undefined): string | undefined {
  if (!color) return undefined;
  return TONE_CLASS[color as A2UIColorToken] ?? "text-foreground";
}

/** A colour the catalog does not name is passed through as a CSS colour. */
export function toneStyle(color: string | undefined): string | undefined {
  if (!color) return undefined;
  return TONE_CLASS[color as A2UIColorToken] ? undefined : color;
}

export function radiusClass(value: A2UIRadius | undefined): string | undefined {
  if (value === undefined || typeof value === "number" || typeof value === "object") return undefined;
  return RADIUS_CLASS[value];
}

export function radiusStyle(value: A2UIRadius | undefined): string | undefined {
  if (value === undefined) return undefined;
  if (typeof value === "number") return `${value}px`;
  if (typeof value === "object") {
    const corner = (side: A2UILength) => (typeof side === "number" ? `${side}px` : (side ?? "0"));
    return [value.topLeft, value.topRight, value.bottomRight, value.bottomLeft]
      .map(corner)
      .join(" ");
  }
  return RADIUS_CLASS[value] ? undefined : value;
}

export interface A2UITextProps {
  color?: string;
  fontWeight?: keyof typeof WEIGHT_CLASS;
  textAlign?: "start" | "center" | "end";
  italic?: boolean;
  truncate?: boolean;
  maxLines?: number;
  tabularNums?: boolean;
  width?: A2UILength;
  fontSize?: A2UILength;
  lineHeight?: A2UILength;
  minLines?: number;
  strong?: boolean;
  underline?: boolean;
  lineThrough?: boolean;
  preserveWhitespace?: boolean;
  highlight?: "green" | "orange" | "pink" | boolean;
}

export function textClass(props: A2UITextProps): string {
  const {
    color,
    fontWeight,
    textAlign,
    italic,
    truncate,
    tabularNums,
    strong,
    underline,
    lineThrough,
    preserveWhitespace,
    highlight,
  } = props;
  return cn(
    toneClass(color),
    fontWeight && WEIGHT_CLASS[fontWeight],
    textAlign === "start" && "text-start",
    textAlign === "center" && "text-center",
    textAlign === "end" && "text-end",
    italic && "italic",
    truncate && "truncate",
    tabularNums && "tabular-nums",
    strong && "font-strong",
    underline && "underline",
    lineThrough && "line-through",
    preserveWhitespace && "whitespace-pre-wrap",
    highlight === true && HIGHLIGHT_CLASS.orange,
    typeof highlight === "string" && HIGHLIGHT_CLASS[highlight],
  );
}

export function textStyle(props: A2UITextProps): CSSProperties {
  const { color, maxLines, width, fontSize, lineHeight, minLines } = props;
  return {
    color: toneStyle(color),
    width: lengthStyle(width),
    fontSize: lengthStyle(fontSize),
    lineHeight: lineHeight === undefined ? undefined : String(lineHeight),
    minHeight: minLines === undefined ? undefined : `${minLines}em`,
    ...(maxLines === undefined
      ? {}
      : {
          display: "-webkit-box",
          WebkitBoxOrient: "vertical" as const,
          WebkitLineClamp: maxLines,
          overflow: "hidden",
        }),
  };
}

export interface A2UIBoxProps {
  align?: "start" | "center" | "end" | "baseline" | "stretch";
  justify?: "start" | "center" | "end" | "spaceBetween" | "spaceAround" | "spaceEvenly" | "stretch";
  wrap?: "nowrap" | "wrap" | "wrap-reverse";
  gap?: A2UILength;
  rowGap?: A2UILength;
  columnGap?: A2UILength;
  padding?: A2UILength;
  width?: A2UILength;
  height?: A2UILength;
  minWidth?: A2UILength;
  maxWidth?: A2UILength;
  minHeight?: A2UILength;
  maxHeight?: A2UILength;
  minSize?: A2UILength;
  maxSize?: A2UILength;
  flex?: number;
  weight?: number;
  aspectRatio?: string;
  radius?: A2UIRadius;
  background?: string;
  border?: boolean;
  borderColor?: keyof typeof BORDER_COLOR_CLASS;
  shadow?: boolean; // design-allow-raw: the A2UI catalog names this prop, not a Tailwind class
  shadowStyle?: "none" | "sm" | "md";
  scrollable?: boolean;
  clip?: boolean;
  inline?: boolean;
  flush?: boolean;
  disableAutoSpacing?: boolean;
}

const ALIGN_CLASS = {
  start: "items-start",
  center: "items-center",
  end: "items-end",
  baseline: "items-baseline",
  stretch: "items-stretch",
} as const;

const JUSTIFY_CLASS = {
  start: "justify-start",
  center: "justify-center",
  end: "justify-end",
  spaceBetween: "justify-between",
  spaceAround: "justify-around",
  spaceEvenly: "justify-evenly",
} as const;
const WRAP_CLASS = {
  nowrap: "flex-nowrap",
  wrap: "flex-wrap",
  "wrap-reverse": "flex-wrap-reverse",
} as const;

export function boxClass(props: A2UIBoxProps): string {
  const {
    align,
    justify,
    wrap,
    radius,
    background,
    border,
    borderColor,
    shadow, // design-allow-raw: the A2UI catalog names this prop, not a Tailwind class
    shadowStyle,
    scrollable,
    clip,
    inline,
    flush,
    disableAutoSpacing,
  } = props;
  return cn(
    "flex flex-col",
    inline ? "inline-flex" : undefined,
    align && ALIGN_CLASS[align],
    justify && justify !== "stretch" ? JUSTIFY_CLASS[justify as keyof typeof JUSTIFY_CLASS] : undefined,
    wrap && WRAP_CLASS[wrap],
    !disableAutoSpacing && "gap-3",
    radiusClass(radius),
    background && BACKGROUND_CLASS[background],
    border && "border",
    borderColor && BORDER_COLOR_CLASS[borderColor],
    // design-allow-raw: the A2UI catalog names this prop, not a Tailwind class
    shadow === undefined ? undefined : shadow ? "shadow-raised" : "shadow-none",
    shadowStyle === "none" && "shadow-none",
    shadowStyle === "sm" && "shadow-raised",
    shadowStyle === "md" && "shadow-raised",
    scrollable && "overflow-auto",
    clip && "overflow-hidden",
    flush && "p-0",
  );
}

export function boxStyle(props: A2UIBoxProps): CSSProperties {
  const { gap, rowGap, columnGap, padding, flex, weight, aspectRatio, radius, background, minSize, maxSize } =
    props;
  const unknownBackground = background && !BACKGROUND_CLASS[background] ? background : undefined;
  return {
    gap: spaceStyle(gap),
    rowGap: spaceStyle(rowGap),
    columnGap: spaceStyle(columnGap),
    padding: spaceStyle(padding),
    width: lengthStyle(props.width),
    height: lengthStyle(props.height),
    minWidth: lengthStyle(minSize ?? props.minWidth),
    maxWidth: lengthStyle(maxSize ?? props.maxWidth),
    minHeight: lengthStyle(minSize ?? props.minHeight),
    maxHeight: lengthStyle(maxSize ?? props.maxHeight),
    flex: flex === undefined ? undefined : `${flex} 1 0%`,
    flexGrow: weight,
    aspectRatio,
    borderRadius: radiusStyle(radius),
    background: unknownBackground,
    justifyContent: props.justify === "stretch" ? "stretch" : undefined,
  };
}

/** The 8, 16 and 24px padding presets of a card's `size`. */
export const CARD_PADDING: Record<"sm" | "md" | "lg", number> = { sm: 8, md: 16, lg: 24 };
