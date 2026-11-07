import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...values: ClassValue[]) {
  return twMerge(clsx(values));
}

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

/** Keyboard focus ring, identical on every control. */
export const focusRing =
  "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
