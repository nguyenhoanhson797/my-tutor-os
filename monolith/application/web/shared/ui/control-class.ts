import { cn, focusRing } from "./styles";

/*
 * Class recipes for the kit's buttons and fields. Height, padding, weight and text size come from
 * the theme's scale (h-control, px-4, font-label, text-size-sm); the edge, resting shadow and hover
 * lift come from `.mt-btn` and `.mt-field` (control-chrome.css). The kit Button and a link styled
 * as a button both compile these classes, so feature code never writes its own
 * `h-9 rounded-control border ...` string and a theme reaches every control.
 */

export type ButtonClassVariant =
  | "primary"
  | "ink"
  | "secondary"
  | "soft"
  | "success"
  | "start"
  | "danger"
  | "danger-soft"
  | "danger-text"
  | "outline"
  | "ghost"
  | "link";
export type ButtonClassSize = "sm" | "md" | "lg";

const BUTTON_BASE =
  "mt-btn inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-control shadow-control font-label no-underline disabled:pointer-events-none disabled:cursor-not-allowed disabled:border-border disabled:bg-muted disabled:text-muted-foreground disabled:shadow-none aria-disabled:pointer-events-none aria-disabled:cursor-not-allowed aria-disabled:border-border aria-disabled:bg-muted aria-disabled:text-muted-foreground aria-disabled:shadow-none";

const BUTTON_SIZE: Record<ButtonClassSize, string> = {
  sm: "h-control-sm px-3 text-size-sm",
  md: "h-control px-4 text-size-sm",
  lg: "h-control-lg px-5 text-size-base",
};

// This map is the single visual recipe for every button: the kit Button and a link styled with
// buttonClass both compile to these classes, so the two cannot drift in size, edge, shadow or hover
// colour.
const BUTTON_VARIANT: Record<ButtonClassVariant, string> = {
  primary: "border-control-filled bg-primary text-primary-foreground hover:bg-brand-hover",
  ink: "border-ink bg-ink text-ink-foreground hover:brightness-110",
  // Quiet at rest, light yellow on hover (the theme's secondary role); the control edge keeps it
  // on the same 2px ink system as the primary button.
  secondary: "border-[color:var(--color-border-control)] bg-card text-foreground hover:bg-secondary",
  soft: "border-transparent bg-brand-soft text-brand-soft-foreground hover:bg-[color-mix(in_srgb,var(--color-brand-soft)_78%,var(--color-brand))]",
  // `text-success-foreground` is the text role on a soft success tint; a solid fill takes its own.
  success: "border-control-filled bg-success text-[color:var(--color-success-foreground)] hover:brightness-95",
  start: "border-control-filled bg-teal text-[color:var(--color-teal-foreground)] hover:brightness-95",
  danger: "border-control-filled bg-destructive text-destructive-foreground hover:brightness-95",
  // Quiet destructive action: neutral until reached for, then a destructive edge and tint.
  "danger-soft":
    "border-[color:var(--color-border-control)] bg-card text-muted-foreground hover:border-destructive hover:bg-destructive-surface hover:text-destructive-soft-foreground",
  // A destructive text/icon action: no box at rest, a destructive tint on hover.
  "danger-text":
    "mt-btn-flat border-0 bg-transparent text-destructive shadow-none hover:bg-destructive-surface hover:text-destructive-soft-foreground",
  outline: "border-brand-text bg-surface text-brand-text hover:border-brand-hover hover:bg-brand-soft",
  ghost: "mt-btn-flat border-0 bg-transparent text-foreground shadow-none hover:bg-muted",
  link: "mt-btn-flat h-auto border-0 bg-transparent p-0 text-brand-text shadow-none hover:text-brand-hover hover:underline",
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
