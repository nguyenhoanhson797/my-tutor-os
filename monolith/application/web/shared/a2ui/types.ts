import type { ReactNode } from "react";

import type { A2UIChecks } from "./checks";

/**
 * The props each override accepts, as the catalog declares them.
 *
 * `GenerativeUIComponentProps<typeof standardUI, ...>` resolves to `any` in the
 * published CopilotKit types, so it cannot hold an adapter to the catalog. These
 * interfaces mirror the component schemas in
 * `docs/contracts/a2ui-standard-catalog.json` (props, slots, events and writable
 * props); the export test keeps the catalog names in step with the overrides.
 */

export type A2UIAction = () => Promise<unknown>;
export type A2UILength = number | string;

export type A2UIColor =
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

export type A2UIFontWeight = "normal" | "medium" | "semibold" | "bold";
export type A2UITextAlign = "start" | "center" | "end";

export type A2UIRadius =
  | "2xs"
  | "xs"
  | "sm"
  | "md"
  | "lg"
  | "xl"
  | "2xl"
  | "3xl"
  | "4xl"
  | "full"
  | number
  | string
  | {
      topLeft?: A2UILength;
      topRight?: A2UILength;
      bottomLeft?: A2UILength;
      bottomRight?: A2UILength;
    };

export type A2UIOption = string | { value: string; label: string; description?: string };

export interface TitleProps {
  component: "Title";
  text: string;
  color?: A2UIColor | string;
  fontWeight?: A2UIFontWeight;
  textAlign?: A2UITextAlign;
  italic?: boolean;
  truncate?: boolean;
  maxLines?: number;
  tabularNums?: boolean;
  width?: A2UILength;
  size?: "sm" | "md" | "lg" | "xl" | "2xl" | "3xl" | "4xl" | "5xl";
  strong?: boolean;
}

export interface TextProps {
  component: "Text";
  text?: string | number;
  children?: ReactNode;
  color?: A2UIColor | string;
  fontWeight?: A2UIFontWeight;
  textAlign?: A2UITextAlign;
  italic?: boolean;
  truncate?: boolean;
  maxLines?: number;
  tabularNums?: boolean;
  width?: A2UILength;
  weight?: number;
  size?: "3xs" | "2xs" | "xs" | "sm" | "md" | "lg";
  fontSize?: A2UILength;
  lineHeight?: A2UILength;
  minLines?: number;
  strong?: boolean;
  underline?: boolean;
  lineThrough?: boolean;
  inline?: boolean;
  preserveWhitespace?: boolean;
  highlight?: "green" | "orange" | "pink" | boolean;
}

export interface CaptionProps {
  component: "Caption";
  text: string | number;
  color?: A2UIColor | string;
  size?: "sm" | "md" | "lg";
  fontWeight?: A2UIFontWeight;
  textAlign?: A2UITextAlign;
  truncate?: boolean;
  maxLines?: number;
}

export interface LabelProps {
  component: "Label";
  text: string | number;
  htmlFor?: string;
  color?: A2UIColor | string;
  size?: "3xs" | "2xs" | "xs" | "sm" | "md" | "lg";
  fontWeight?: A2UIFontWeight;
  textAlign?: A2UITextAlign;
  truncate?: boolean;
  width?: A2UILength;
}

export interface ButtonProps {
  component: "Button";
  label?: string;
  onClick?: A2UIAction;
  checks?: A2UIChecks;
  text?: string;
  variant?: "default" | "primary" | "soft" | "borderless";
  block?: boolean;
  disabled?: boolean;
  loading?: boolean;
  submit?: boolean;
  icon?: string;
  uniform?: boolean;
  href?: string;
  copy?: string;
  child?: ReactNode;
  children?: ReactNode;
  color?: "primary" | "secondary" | "danger";
  size?: "sm" | "md" | "lg";
  weight?: number;
  pill?: boolean;
}

export interface TextFieldProps {
  component: "TextField";
  label?: string;
  value?: string | number;
  setValue?: (value: string | number) => void;
  checks?: A2UIChecks;
  placeholder?: string;
  variant?: "shortText" | "longText" | "number" | "obscured" | "email" | "url" | "tel";
  name?: string;
  required?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  autoSelect?: boolean;
  mask?: string;
  weight?: number;
  size?: "sm" | "md" | "lg" | "xl";
  pill?: boolean;
}

export interface TextAreaProps {
  component: "TextArea";
  label?: string;
  value?: string;
  setValue?: (value: string) => void;
  checks?: A2UIChecks;
  placeholder?: string;
  rows?: number;
  maxRows?: number;
  autoResize?: boolean;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  invalid?: boolean;
  weight?: number;
  size?: "sm" | "md" | "lg" | "xl";
}

export interface SelectProps {
  component: "Select";
  label?: string;
  options?: readonly A2UIOption[];
  value?: string;
  setValue?: (value: string) => void;
  checks?: A2UIChecks;
  placeholder?: string;
  name?: string;
  required?: boolean;
  disabled?: boolean;
  clearable?: boolean;
  clearLabel?: string;
  searchable?: boolean;
  icon?: string;
  block?: boolean;
  size?: "sm" | "md" | "lg" | "xl";
  pill?: boolean;
  weight?: number;
}

export interface CheckBoxProps {
  component: "CheckBox";
  label?: string;
  value?: boolean;
  setValue?: (value: boolean) => void;
  checks?: A2UIChecks;
  name?: string;
  disabled?: boolean;
  required?: boolean;
  shape?: "round" | "square";
  weight?: number;
  lineThrough?: boolean;
}

export interface RadioGroupProps {
  component: "RadioGroup";
  label?: string;
  options?: readonly A2UIOption[];
  value?: string;
  setValue?: (value: string) => void;
  checks?: A2UIChecks;
  name?: string;
  direction?: "row" | "col";
  variant?: "list" | "pills" | "cards";
  disabled?: boolean;
  required?: boolean;
}

export interface CardProps {
  component: "Card";
  children?: ReactNode;
  child?: ReactNode;
  variant?: "default" | "outline" | "section" | "soft" | "elevated" | "transparent";
  onVisible?: A2UIAction;
  align?: "start" | "center" | "end" | "baseline" | "stretch";
  justify?: "start" | "center" | "end" | "spaceBetween" | "spaceAround" | "spaceEvenly" | "stretch";
  wrap?: "nowrap" | "wrap" | "wrap-reverse";
  gap?: A2UILength;
  rowGap?: A2UILength;
  columnGap?: A2UILength;
  padding?: A2UILength;
  background?: string;
  border?: boolean;
  borderColor?: "default" | "subtle" | "strong" | "info" | "warning" | "caution" | "success" | "danger" | "discovery";
  radius?: A2UIRadius;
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
  scrollable?: boolean;
  clip?: boolean;
  shadow?: boolean;
  inline?: boolean;
  role?: string;
  flush?: boolean;
  disableAutoSpacing?: boolean;
  shadowStyle?: "none" | "sm" | "md";
  size?: "sm" | "md" | "lg";
}

export interface ModalProps {
  component: "Modal";
  trigger?: ReactNode;
  content?: ReactNode;
  title?: string;
  open?: boolean;
  setOpen?: (open: boolean) => void;
  maxWidth?: number | string;
  weight?: number;
}

export interface TooltipProps {
  /** The node envelope carries the name; the Tooltip schema declares slots only. */
  component?: "Tooltip";
  trigger?: ReactNode;
  content?: ReactNode;
}
