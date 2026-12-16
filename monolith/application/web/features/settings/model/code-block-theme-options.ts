import type { CSSProperties } from "react";

/**
 * Lightweight metadata for the curated Prism code-block themes.
 *
 * The General settings page only needs the selectable IDs and labels; the
 * style objects live behind `code-block-theme-styles.ts` (and the full static
 * registry in `code-block-themes.ts`), so opening General never pulls all 46
 * Prism theme modules into its chunk.
 */

export type PrismTheme = {
  [key: string]: CSSProperties;
};

/** Saved ID for a code block theme. Used in storage and as a stable identifier.
 *
 * These are camelCase versions of the Prism file names (e.g., "one-dark.js" -> "oneDark").
 * They remain stable across updates and are safe to persist.
 */
export type CodeBlockThemeId =
  | "oneDark"
  | "a11yDark"
  | "a11yOneLight"
  | "atomDark"
  | "base16AteliersulphurpoolLight"
  | "cb"
  | "coldarkCold"
  | "coldarkDark"
  | "coyWithoutShadows"
  | "coy"
  | "darcula"
  | "dark"
  | "dracula"
  | "duotoneDark"
  | "duotoneEarth"
  | "duotoneForest"
  | "duotoneLight"
  | "duotoneSea"
  | "duotoneSpace"
  | "funky"
  | "ghcolors"
  | "gruvboxDark"
  | "gruvboxLight"
  | "holiTheme"
  | "hopscotch"
  | "lucario"
  | "materialDark"
  | "materialLight"
  | "materialOceanic"
  | "nightOwl"
  | "nord"
  | "okaidia"
  | "oneLight"
  | "pojoaque"
  | "prism"
  | "shadesOfPurple"
  | "solarizedDarkAtom"
  | "solarizedlight"
  | "synthwave84"
  | "tomorrow"
  | "twilight"
  | "vsDark"
  | "vs"
  | "vscDarkPlus"
  | "xonokai"
  | "zTouch";

/** A single selectable theme: stable ID plus human-readable label, no styles. */
export interface CodeBlockThemeChoice {
  /** Stable camelCase ID used for storage and lookup. */
  id: CodeBlockThemeId;
  /** Human-readable label (e.g., "One Dark", "VSC Dark Plus"). */
  label: string;
}

/** All installed Prism themes available as selectable options (metadata only). */
export const CODE_BLOCK_THEME_OPTIONS: readonly CodeBlockThemeChoice[] = [
  { id: "a11yDark", label: "A11Y Dark" },
  { id: "a11yOneLight", label: "A11Y One Light" },
  { id: "atomDark", label: "Atom Dark" },
  {
    id: "base16AteliersulphurpoolLight",
    label: "Base16 Atelier Sulphurpool Light",
  },
  { id: "cb", label: "CB" },
  { id: "coldarkCold", label: "Coldark Cold" },
  { id: "coldarkDark", label: "Coldark Dark" },
  {
    id: "coyWithoutShadows",
    label: "Coy Without Shadows",
  },
  { id: "coy", label: "Coy" },
  { id: "darcula", label: "Darcula" },
  { id: "dark", label: "Dark" },
  { id: "dracula", label: "Dracula" },
  { id: "duotoneDark", label: "Duotone Dark" },
  { id: "duotoneEarth", label: "Duotone Earth" },
  { id: "duotoneForest", label: "Duotone Forest" },
  { id: "duotoneLight", label: "Duotone Light" },
  { id: "duotoneSea", label: "Duotone Sea" },
  { id: "duotoneSpace", label: "Duotone Space" },
  { id: "funky", label: "Funky" },
  { id: "ghcolors", label: "GH Colors" },
  { id: "gruvboxDark", label: "Gruvbox Dark" },
  { id: "gruvboxLight", label: "Gruvbox Light" },
  { id: "holiTheme", label: "Holi Theme" },
  { id: "hopscotch", label: "Hopscotch" },
  { id: "lucario", label: "Lucario" },
  { id: "materialDark", label: "Material Dark" },
  { id: "materialLight", label: "Material Light" },
  { id: "materialOceanic", label: "Material Oceanic" },
  { id: "nightOwl", label: "Night Owl" },
  { id: "nord", label: "Nord" },
  { id: "okaidia", label: "Okaidia" },
  { id: "oneDark", label: "One Dark" },
  { id: "oneLight", label: "One Light" },
  { id: "pojoaque", label: "Pojoaque" },
  { id: "prism", label: "Prism" },
  { id: "shadesOfPurple", label: "Shades of Purple" },
  {
    id: "solarizedDarkAtom",
    label: "Solarized Dark Atom",
  },
  { id: "solarizedlight", label: "Solarized Light" },
  { id: "synthwave84", label: "Synthwave 84" },
  { id: "tomorrow", label: "Tomorrow" },
  { id: "twilight", label: "Twilight" },
  { id: "vsDark", label: "VS Dark" },
  { id: "vs", label: "VS" },
  { id: "vscDarkPlus", label: "VSC Dark Plus" },
  { id: "xonokai", label: "Xonokai" },
  { id: "zTouch", label: "Z Touch" },
] as const;

/** The default theme ID when no user preference is set. */
export const DEFAULT_CODE_BLOCK_THEME_ID: CodeBlockThemeId = "oneDark";

/** Extract the background color from a Prism style object.
 *
 * Returns the background color if available, or undefined if not.
 * This is used for theme-derived background styling.
 */
export function getCodeBlockThemeBackground(
  style: PrismTheme,
): string | undefined {
  const preStyle = style['pre[class*="language-"]'];
  if (preStyle && typeof preStyle === "object") {
    const backgroundColor = preStyle.backgroundColor;
    if (typeof backgroundColor === "string") {
      return backgroundColor;
    }
    const background = preStyle.background;
    if (typeof background === "string") {
      return background;
    }
  }
  return undefined;
}
