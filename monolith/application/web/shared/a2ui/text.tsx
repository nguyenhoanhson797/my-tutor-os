"use client";

import type { ReactNode } from "react";

import { Heading, Text as KitText, cn } from "@/shared/ui";

import {
  textClass,
  textStyle,
  toneClass,
  type A2UITextProps as A2UITypography,
} from "./props";
import type {
  CaptionProps as A2UICaptionProps,
  LabelProps as A2UILabelProps,
  TextProps as A2UITextProps,
  TitleProps as A2UITitleProps,
} from "./types";

/** The plain text of a rendered node, for the string-only corners of the kit. */
export function plainText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(plainText).join("");
  if (node && typeof node === "object" && "props" in node) {
    return plainText((node as { props?: { children?: ReactNode } }).props?.children);
  }
  return "";
}

const TITLE_LEVEL = { sm: 4, md: 3, lg: 3, xl: 2, "2xl": 2, "3xl": 2, "4xl": 2, "5xl": 2 } as const;
const TITLE_SIZE = {
  sm: "base",
  md: "base",
  lg: "lg",
  xl: "xl",
  "2xl": "2xl",
  "3xl": "3xl",
  "4xl": "4xl",
  "5xl": "4xl",
} as const;

export function A2UITitle(props: A2UITitleProps) {
  const {
    text,
    color,
    fontWeight,
    textAlign,
    italic,
    truncate,
    maxLines,
    tabularNums,
    width,
    size = "md",
    strong = true,
  } = props;
  const typography: A2UITypography = {
    color,
    fontWeight,
    textAlign,
    italic,
    truncate,
    maxLines,
    tabularNums,
    width,
    strong,
  };
  return (
    <Heading
      level={TITLE_LEVEL[size]}
      size={TITLE_SIZE[size]}
      className={cn(textClass(typography), !strong && "font-normal")}
      style={textStyle(typography)}
    >
      {text}
    </Heading>
  );
}

const TEXT_SIZE = {
  "3xs": "micro",
  "2xs": "micro",
  xs: "xs",
  sm: "sm",
  md: "base",
  lg: "lg",
} as const;

export function A2UIText(props: A2UITextProps) {
  const {
    text,
    children,
    color,
    fontWeight,
    textAlign,
    italic,
    truncate,
    maxLines,
    tabularNums,
    width,
    weight,
    size = "md",
    fontSize,
    lineHeight,
    minLines,
    strong = false,
    underline,
    lineThrough,
    inline = false,
    preserveWhitespace,
    highlight,
  } = props;
  const typography: A2UITypography = {
    color,
    fontWeight,
    textAlign,
    italic,
    truncate,
    maxLines,
    tabularNums,
    width,
    fontSize,
    lineHeight,
    minLines,
    strong,
    underline,
    lineThrough,
    preserveWhitespace,
    highlight,
  };
  return (
    <KitText
      as={inline ? "span" : "p"}
      size={TEXT_SIZE[size]}
      className={cn(textClass(typography), inline && "inline")}
      style={{ ...textStyle(typography), flexGrow: weight }}
    >
      {text}
      {children}
    </KitText>
  );
}

const CAPTION_SIZE = { sm: "micro", md: "xs", lg: "sm" } as const;

export function A2UICaption(props: A2UICaptionProps) {
  const { text, color, size = "lg", fontWeight, textAlign, truncate, maxLines } = props;
  const typography: A2UITypography = { color, fontWeight, textAlign, truncate, maxLines };
  return (
    <KitText
      size={CAPTION_SIZE[size]}
      className={cn(toneClass(color) ?? "text-muted-foreground", textClass(typography))}
      style={textStyle(typography)}
    >
      {text}
    </KitText>
  );
}

const LABEL_CLASS = {
  "3xs": "text-size-micro",
  "2xs": "text-size-micro",
  xs: "text-xs",
  sm: "text-sm",
  md: "text-base",
  lg: "text-lg",
} as const;

export function A2UILabel(props: A2UILabelProps) {
  const {
    text,
    htmlFor,
    color,
    size = "sm",
    fontWeight = "medium",
    textAlign,
    truncate,
    width,
  } = props;
  const typography: A2UITypography = { color, fontWeight, textAlign, truncate, width };
  return (
    <label
      htmlFor={htmlFor}
      className={cn("block font-label text-foreground", LABEL_CLASS[size], textClass(typography))}
      style={textStyle(typography)}
    >
      {text}
    </label>
  );
}
