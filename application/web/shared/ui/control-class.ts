import { cn, focusRing } from "./styles";

/*
 * Class recipes for buttons and fields that are not antd components: a link that looks like a
 * button, a native input, select or textarea. Height, padding, weight and text size come from the
 * theme's scale (h-control, px-4, font-label, text-size-sm); the edge, resting shadow and hover lift
 * come from `.mt-btn` and `.mt-field` (control-chrome.css). Feature code calls these instead of
 * writing its own `h-9 rounded-control border ...` string, so a theme reaches every control.
 * Prefer the kit's Button where the element is a real button.
 */

export type ButtonClassVariant = "primary" | "ink" | "secondary" | "success" | "start" | "danger";
export type ButtonClassSize = "sm" | "md" | "lg";

const BUTTON_BASE =
  "mt-btn inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-control font-label disabled:cursor-not-allowed disabled:border-border disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none disabled:hover:border-border disabled:hover:brightness-100 aria-disabled:cursor-not-allowed aria-disabled:border-border aria-disabled:bg-muted aria-disabled:text-muted-foreground aria-disabled:shadow-none aria-disabled:hover:border-border aria-disabled:hover:brightness-100";

const BUTTON_SIZE: Record<ButtonClassSize, string> = {
  sm: "h-control-sm px-3 text-size-sm",
  md: "h-control px-4 text-size-sm",
  lg: "h-control-lg px-5 text-size-base",
};

// A solid fill takes its own foreground role and the theme's filled edge (transparent where the
// theme has none, so the fill shows through, as antd draws a solid button).
const BUTTON_VARIANT: Record<ButtonClassVariant, string> = {
  primary: "border-control-filled bg-primary text-primary-foreground hover:brightness-95",
  ink: "border-ink bg-ink text-ink-foreground hover:brightness-110",
  secondary: "border-border bg-card text-foreground hover:border-border-strong hover:bg-muted",
  // `text-success-foreground` is the text role on a soft success tint; a solid fill takes its own.
  success: "border-control-filled bg-success text-[color:var(--color-success-foreground)] hover:brightness-95",
  start: "border-control-filled bg-teal text-[color:var(--color-teal-foreground)] hover:brightness-95",
  danger: "border-control-filled bg-destructive text-destructive-foreground hover:brightness-95",
};

export function buttonClass(
  { variant = "secondary", size = "md" }: { variant?: ButtonClassVariant; size?: ButtonClassSize } = {},
  ...extra: Parameters<typeof cn>
) {
  return cn(BUTTON_BASE, BUTTON_SIZE[size], BUTTON_VARIANT[variant], focusRing, ...extra);
}

export type IconButtonClassSize = "sm" | "md" | "lg";

const ICON_BUTTON_SIZE: Record<IconButtonClassSize, string> = {
  sm: "h-control-sm w-control-sm",
  md: "h-control w-control",
  lg: "h-control-lg w-control-lg",
};

/** A borderless square icon button: quiet at rest, a muted fill on hover. */
export function iconButtonClass(size: IconButtonClassSize = "md", ...extra: Parameters<typeof cn>) {
  return cn(
    "inline-flex shrink-0 items-center justify-center rounded-control text-muted-foreground transition-colors duration-[var(--motion-fast)] hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-45",
    focusRing,
    ICON_BUTTON_SIZE[size],
    ...extra,
  );
}

const FIELD_BASE =
  "mt-field block w-full rounded-control bg-background text-foreground outline-none placeholder:text-muted-foreground disabled:cursor-not-allowed disabled:opacity-60";

const FIELD_SIZE = {
  sm: "min-h-control-sm px-2 text-size-sm",
  md: "min-h-control px-3 text-size-sm",
  lg: "min-h-control-lg px-4 text-size-base",
} as const;

export function fieldClass(size: keyof typeof FIELD_SIZE = "md", ...extra: Parameters<typeof cn>) {
  return cn(FIELD_BASE, FIELD_SIZE[size], ...extra);
}
