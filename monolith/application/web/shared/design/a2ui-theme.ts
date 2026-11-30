import type { GenerativeUITheme } from "@copilotkit/react-core/v2/generative-ui";

/**
 * The A2UI theme for every generated surface, mapped onto the app's design
 * tokens.
 *
 * Values are CSS variables, not literals, so a surface follows the active
 * theme (`data-theme`) and the light/dark token sets (`data-mode`) instead of
 * pinning a second copy of the palette. CopilotKit only switches its own dark
 * palette under a `.dark` ancestor, which this app does not use.
 *
 * The four shadow slots are lossy by design (`docs/design/80-a2ui-catalog-and-overrides.md`):
 * the library has no slot for the product's floating 8px panel or its scrim,
 * which is why Popover and Modal are component overrides rather than theme
 * values.
 */
export const A2UI_THEME = {
  "--a2ui-color-accent": "var(--color-brand)",
  "--a2ui-color-on-accent": "var(--color-brand-foreground)",
  "--a2ui-color-control": "var(--color-surface)",
  "--a2ui-color-focus": "var(--color-focus-ring)",
  "--a2ui-color-surface": "var(--color-surface)",
  "--a2ui-color-surface-secondary": "var(--color-surface-muted)",
  "--a2ui-color-surface-elevated": "var(--color-surface-raised)",
  "--a2ui-color-panel": "var(--color-surface)",
  "--a2ui-color-text-default": "var(--color-text)",
  "--a2ui-color-text-secondary": "var(--color-text-muted)",
  "--a2ui-color-text-tertiary": "var(--color-text-subtle)",
  "--a2ui-color-border-default": "var(--color-border)",
  "--a2ui-color-border-subtle": "var(--color-border-subtle)",
  "--a2ui-color-border-strong": "var(--color-border-strong)",
  "--a2ui-color-border-control": "var(--color-border-control)",
  "--a2ui-font-family": "var(--font-body)",
  "--a2ui-radius-sm": "var(--radius-sm)",
  "--a2ui-radius-md": "var(--radius-md)",
  "--a2ui-radius-lg": "var(--radius-lg)",
  "--a2ui-radius-xl": "var(--radius-xl)",
  "--a2ui-chart-1": "var(--color-brand)",
  "--a2ui-chart-2": "var(--color-teal)",
  "--a2ui-chart-3": "var(--color-violet)",
  "--a2ui-chart-4": "var(--color-info)",
  "--a2ui-chart-5": "var(--color-rose)",
  "--a2ui-chart-6": "var(--color-warning)",
  // The four shadow slots, in the doc's mapping: a flat card, the hard control
  // shadow, and the raised panel for both soft and md.
  "--a2ui-shadow-xs": "var(--shadow-card)",
  "--a2ui-shadow-sm": "var(--shadow-control)",
  "--a2ui-shadow-soft": "var(--shadow-raised)",
  "--a2ui-shadow-md": "var(--shadow-raised)",
} satisfies GenerativeUITheme;
