import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

const SCALE_STEPS = ["micro", "caption", "xs", "compact", "sm", "base", "lg", "xl", "2xl", "3xl", "4xl"];
const TYPE_ROLES = ["display", "heading-1", "heading-2", "heading-3", "heading-4", "body", "body-sm", "label", "label-sm"];

/*
 * The theme's type utilities (size-only steps, roles, theme weights) are not in tailwind-merge's
 * default vocabulary: it reads `text-size-sm` as a text colour and drops it when a later
 * `text-muted-foreground` arrives. Registering them keeps size, role and weight conflicts
 * resolving against each other, and never against a colour or a font family.
 */
const twMerge = extendTailwindMerge({
  extend: {
    classGroups: {
      "font-size": [{ text: [...SCALE_STEPS.map((step) => `size-${step}`), ...SCALE_STEPS, ...TYPE_ROLES] }],
      "font-weight": [{ font: ["heading", "strong", "label"] }],
    },
  },
});

export function cn(...values: ClassValue[]) {
  return twMerge(clsx(values));
}

/** Utility names the theme adds, exported for the test that keeps them in step with the generator. */
export const THEME_TYPE_UTILITIES = {
  steps: SCALE_STEPS,
  roles: TYPE_ROLES,
  weights: ["heading", "strong", "label"],
} as const;

/*
 * Shape and focus recipes shared by the kit. Each reads the theme's shape and
 * focus roles through generated utilities, so a theme changes them without any
 * feature code changing. The strings stay literal so Tailwind can see them.
 */

/**
 * Resting shadow of a control. Its radius comes from antd's size tokens, so a
 * button keeps antd's small, middle and large steps (ghost sets its own radius).
 */
export const controlShape = "shadow-control";

/** Corner radius and hairline border of a surface panel (cards, dialogs). */
export const panelChrome = "rounded-card border-panel";

/**
 * Filled edge of a brand control that is not a kit Button: a 2px inset ring in the theme's
 * filled-edge role (`--color-border-control-filled`). Pop draws its ink edge; a theme without a
 * filled edge draws a transparent one. An inset ring keeps the box size, so no theme's layout moves.
 * Inset, not a border, so the focus ring (an outer ring) is never drawn over it.
 */
export const filledEdge = "ring-2 ring-inset ring-control-filled";

/** Keyboard focus ring, identical on every control. */
export const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
