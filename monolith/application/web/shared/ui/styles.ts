import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";

const SCALE_STEPS = ["micro", "caption", "xs", "compact", "sm", "base", "lg", "xl", "2xl", "3xl", "4xl", "5xl"];
const TYPE_ROLES = ["display", "heading-1", "heading-2", "heading-3", "heading-4", "body", "body-sm", "label", "label-sm"];

const THEME_UTILITIES = {
  steps: SCALE_STEPS,
  roles: TYPE_ROLES,
  weights: ["heading", "strong", "label"],
  // Names the generated theme adds to Tailwind's spacing, radius and shadow scales.
  // Keep in step with the named keys in padding, margin, gap, height and width.
  spacing: [
    "admin-dialog-height",
    "activity-detail",
    "activity-drawer",
    "agent-home-viewport",
    "avatar-2xl",
    "avatar-3xl",
    "avatar-4xl",
    "avatar-lg",
    "avatar-md",
    "avatar-sm",
    "avatar-xl",
    "avatar-xs",
    "block-drawer",
    "block-tile",
    "capability-gate",
    "card",
    "card-lg",
    "carousel",
    "carousel-md",
    "composer-skeleton",
    "content-feature",
    "content-max",
    "content-narrow",
    "control",
    "control-height",
    "control-height-lg",
    "control-height-sm",
    "control-lg",
    "control-sm",
    "course",
    "course-card",
    "dialog-cap-height",
    "dialog-height",
    "field",
    "field-narrow",
    "field-vw",
    "field-vw-tight",
    "field-wide",
    "gutter",
    "heatmap",
    "heatmap-cell",
    "heatmap-gap",
    "heatmap-legend",
    "icon",
    "icon-2xs",
    "icon-button",
    "icon-indent",
    "icon-indent-tight",
    "icon-lg",
    "icon-md",
    "icon-sm",
    "icon-xs",
    "lesson-switcher",
    "lesson-switcher-wide",
    "market-filters-width",
    "market-rail-width",
    "modal-lg",
    "modal-md",
    "modal-sm",
    "modal-xl",
    "nav-item-height",
    "notification-drawer",
    "page",
    "panel",
    "panel-tall",
    "panel-viewport-offset",
    "popover",
    "provider-card",
    "provider-list",
    "rail-width",
    "reading",
    "search",
    "section",
    "select",
    "select-wide",
    "settings-empty",
    "settings-list",
    "settings-loading",
    "settings-nav-expanded",
    "settings-nav-width",
    "settings-scroll",
    "settings-scroll-xl",
    "settings-sidebar",
    "settings-textarea",
    "settings-tour",
    "sidebar-width",
    "stack",
    "studio-canvas-width",
    "studio-header",
    "studio-header-md",
    "studio-inspector-width",
    "studio-outline-width",
    "subnav-height",
    "subnav-height-mobile",
    "switch-knob",
    "switch-off",
    "switch-on",
    "switch-sm-knob",
    "switch-sm-off",
    "switch-sm-on",
    "switch-sm-track",
    "switch-sm-track-height",
    "switch-track",
    "switch-track-height",
    "task-model",
    "thumbnail",
    "topbar-height",
    "tutor-anchor",
    "tutor-drawer",
    "tutor-viewport",
    "usage-column",
    "usage-table",
  ],
  radius: ["micro", "chip", "nav", "control", "card", "panel"],
  shadow: ["control", "control-hover", "control-active", "field", "card", "raised", "popover", "filled", "focus"],
} as const;

/*
 * The theme's utilities are not in tailwind-merge's default vocabulary. Unregistered, it reads
 * `text-size-sm` as a text colour and drops it when a later `text-muted-foreground` arrives, and it
 * keeps both `h-9` and `h-control` instead of letting the later one win. Registering them keeps
 * size, role, weight, spacing, radius and shadow conflicts resolving against each other, and never
 * against a colour or a font family.
 */
const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      spacing: [...THEME_UTILITIES.spacing],
      radius: [...THEME_UTILITIES.radius],
      shadow: [...THEME_UTILITIES.shadow],
    },
    classGroups: {
      "font-size": [{ text: [...SCALE_STEPS.map((step) => `size-${step}`), ...SCALE_STEPS, ...TYPE_ROLES] }],
      "font-weight": [{ font: [...THEME_UTILITIES.weights] }],
    },
  },
});

export function cn(...values: ClassValue[]) {
  return twMerge(clsx(values));
}

/** Utility names the theme adds, exported for the test that keeps them in step with the generator. */
export const THEME_TYPE_UTILITIES = THEME_UTILITIES;

/*
 * Shape and focus recipes shared by the kit. Each reads the theme's shape and
 * focus roles through generated utilities, so a theme changes them without any
 * feature code changing. The strings stay literal so Tailwind can see them.
 */

/**
 * Resting shadow of a control, dropped while it is disabled. Its radius comes from antd's size
 * tokens, so a button keeps antd's small, middle and large steps (ghost sets its own radius).
 */
export const controlShape = "shadow-control disabled:shadow-none aria-disabled:shadow-none";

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
