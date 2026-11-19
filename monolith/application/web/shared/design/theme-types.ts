/**
 * Types for a validated theme. They mirror the JSDoc typedefs in
 * shared/design/source/theme-format.mjs, which describe what the validator
 * returns. Keep the two in step. Types only: no runtime code.
 */

/** The colour mode a theme is painted in. */
export type ResolvedMode = "light" | "dark";

export type GradientStop = { color: string; at: number };

export type Gradient = { angle: number; stops: GradientStop[] };

export type ThemeGradients = { hero: Gradient; brand: Gradient };

/** A shadow layer names a role (optionally faded) or a literal colour. */
export type ShadowLayer = {
  x: number;
  y: number;
  blur: number;
  spread: number;
  role?: string;
  color?: string;
  opacity?: number;
};

export type PagePattern = {
  kind: "none" | "grid" | "dots";
  role?: string;
  opacity?: number;
  size?: number;
};

/** Density, control sizes, semantic padding and gaps, and the weights the type roles read. */
export type ResolvedScale = {
  spaceUnit: number;
  control: Record<"height" | "heightSm" | "heightLg" | "paddingX" | "iconSize", number>;
  pad: Record<"card" | "cardLg" | "panel" | "page", number>;
  gap: Record<"stack" | "section", number>;
  type: Record<"headingWeight" | "strongWeight" | "labelWeight", number>;
};

/** Shape shared by both modes of a theme. */
export type ResolvedShape = {
  radius: Record<"chip" | "control" | "card" | "panel" | "nav", number>;
  border: {
    /** `filledRole` is the edge a filled control takes; absent, it keeps its own fill. */
    control: { width: number; role: string; filledRole?: string };
    panel: { width: number; role: string };
  };
  shadow: Record<
    "control" | "controlHover" | "controlActive" | "card" | "raised" | "popover" | "filled" | "field",
    ShadowLayer[]
  >;
  controlLift: number;
  pagePattern: PagePattern;
};

/** The dark colour set. Null on a theme that is light-only. */
export type DarkMode = { roles: Record<string, string>; gradients: ThemeGradients };

/** A fully resolved, validated theme (validator output). */
export type ResolvedTheme = {
  schemaVersion: 1;
  id: string;
  label: string;
  description: string;
  roles: Record<string, string>;
  gradients: ThemeGradients;
  dark: DarkMode | null;
  fonts: { display: string; body: string; reading: string };
  scale: ResolvedScale;
  shape: ResolvedShape;
};
