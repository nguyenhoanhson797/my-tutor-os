/**
 * Theme format: the closed vocabulary a theme definition may use. Nothing in a
 * theme reaches CSS unless it is named here. Plain ESM, dependency-free.
 *
 * Validation lives in theme-validate.mjs, CSS/antd emitters in theme-compile.mjs.
 */

export const THEME_SCHEMA_VERSION = 1;

/** Semantic role -> CSS custom property. Declaration order is output order. */
export const SEMANTIC_ROLES = Object.freeze({
  canvas: "--color-canvas",
  surface: "--color-surface",
  surfaceMuted: "--color-surface-muted",
  surfaceSubtle: "--color-surface-subtle",
  surfaceRaised: "--color-surface-raised",
  surfaceInverse: "--color-surface-inverse",
  text: "--color-text",
  textMuted: "--color-text-muted",
  textMutedForeground: "--color-text-muted-foreground",
  textSubtle: "--color-text-subtle",
  textInverse: "--color-text-inverse",
  border: "--color-border",
  borderSubtle: "--color-border-subtle",
  borderStrong: "--color-border-strong",
  brand: "--color-brand",
  brandText: "--color-brand-text",
  brandHover: "--color-brand-hover",
  brandStrong: "--color-brand-strong",
  brandForeground: "--color-brand-foreground",
  brandSoft: "--color-brand-soft",
  brandSoftForeground: "--color-brand-soft-foreground",
  brandSoftBorder: "--color-brand-soft-border",
  ink: "--color-ink",
  inkForeground: "--color-ink-foreground",
  teal: "--color-teal",
  tealForeground: "--color-teal-foreground",
  tealSoft: "--color-teal-soft",
  tealSoftForeground: "--color-teal-soft-foreground",
  violet: "--color-violet",
  violetForeground: "--color-violet-foreground",
  violetSoft: "--color-violet-soft",
  violetSoftForeground: "--color-violet-soft-foreground",
  rose: "--color-rose",
  roseForeground: "--color-rose-foreground",
  roseSoft: "--color-rose-soft",
  roseSoftForeground: "--color-rose-soft-foreground",
  success: "--color-success",
  successForeground: "--color-success-foreground",
  successSoft: "--color-success-soft",
  successSoftForeground: "--color-success-soft-foreground",
  warning: "--color-warning",
  warningSoft: "--color-warning-soft",
  warningSoftForeground: "--color-warning-soft-foreground",
  danger: "--color-danger",
  dangerForeground: "--color-danger-foreground",
  dangerSoft: "--color-danger-soft",
  dangerSoftForeground: "--color-danger-soft-foreground",
  info: "--color-info",
  infoSoft: "--color-info-soft",
  infoSoftForeground: "--color-info-soft-foreground",
  star: "--color-star",
  starForeground: "--color-star-foreground",
  overlay: "--color-overlay",
  focusRing: "--color-focus-ring",
  artScreen: "--color-art-screen",
  // Text on the hero gradient (gradients.hero): title, subtitle and eyebrow.
  heroForeground: "--color-hero-foreground",
  heroMutedForeground: "--color-hero-muted-foreground",
  heroAccent: "--color-hero-accent",
});

/** Role names, in declaration order. */
export const ROLE_NAMES = Object.freeze(Object.keys(SEMANTIC_ROLES));

/** Gradient names; each becomes `--gradient-<name>`. */
export const GRADIENT_ROLES = Object.freeze(["hero", "brand"]);

/** Allow-listed font families -> the CSS variable that next/font defines. */
export const FONT_FAMILIES = Object.freeze({
  Inter: "--font-inter",
  Lora: "--font-lora",
  "Bricolage Grotesque": "--font-bricolage",
  "Nunito Sans": "--font-nunito-sans",
  Lexend: "--font-lexend",
  Nunito: "--font-nunito",
});

/** Inclusive numeric bounds. Lengths are px; opacity and gradient stops are unitless. */
export const BOUNDS = Object.freeze({
  radius: Object.freeze([0, 32]),
  borderWidth: Object.freeze([0, 4]),
  shadowOffsetX: Object.freeze([-16, 16]),
  shadowOffsetY: Object.freeze([-32, 32]),
  shadowBlur: Object.freeze([0, 64]),
  shadowSpread: Object.freeze([-16, 16]),
  lift: Object.freeze([0, 3]),
  patternSize: Object.freeze([8, 200]),
  opacity: Object.freeze([0, 1]),
  gradientAngle: Object.freeze([0, 360]),
  stopAt: Object.freeze([0, 100]),
});

export const RADIUS_ROLES = Object.freeze(["chip", "control", "card", "panel"]);
export const BORDER_ROLES = Object.freeze(["control", "panel"]);
export const SHADOW_ROLES = Object.freeze([
  "control",
  "controlHover",
  "controlActive",
  "card",
  "raised",
  "popover",
  // Under a solid brand fill (a hand-rolled brand control): the kit primary's control shadow in
  // Pop, and each other theme's own card shadow, so their current brand controls do not move.
  "filled",
]);
export const PATTERN_KINDS = Object.freeze(["none", "grid", "dots"]);

/** Structural limits for shadow layers and gradient stops. */
export const MAX_SHADOW_LAYERS = 4;
export const MIN_GRADIENT_STOPS = 2;
export const MAX_GRADIENT_STOPS = 4;

/**
 * @typedef {"light" | "dark"} ThemeMode
 */

/**
 * @typedef {{ color: string, at: number }} GradientStop
 */

/**
 * @typedef {{ angle: number, stops: GradientStop[] }} Gradient
 */

/**
 * A shadow layer takes exactly one of `role` (a semantic role name, optionally
 * faded by `opacity`) or `color` (a literal colour accepted by parseColor).
 * @typedef {{ x: number, y: number, blur: number, spread: number, role?: string, color?: string, opacity?: number }} ShadowLayer
 */

/**
 * @typedef {{ roles: Record<string, string>, gradients: { hero: Gradient, brand: Gradient } }} DarkMode
 */

/**
 * @typedef {{ kind: "none" | "grid" | "dots", role?: string, opacity?: number, size?: number }} PagePattern
 */

/**
 * Fully resolved, validated theme. Mirrored as a TypeScript type in theme-types.ts.
 * @typedef {{
 *   schemaVersion: 1,
 *   id: string,
 *   label: string,
 *   description: string,
 *   roles: Record<string, string>,
 *   gradients: { hero: Gradient, brand: Gradient },
 *   dark: DarkMode | null,
 *   fonts: { display: string, body: string, reading: string },
 *   shape: {
 *     radius: Record<"chip" | "control" | "card" | "panel", number>,
 *     border: { control: { width: number, role: string, filledRole?: string }, panel: { width: number, role: string } },
 *     shadow: Record<"control" | "controlHover" | "controlActive" | "card" | "raised" | "popover" | "filled", ShadowLayer[]>,
 *     controlLift: number,
 *     pagePattern: PagePattern
 *   }
 * }} ResolvedTheme
 */
