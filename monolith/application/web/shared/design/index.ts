/** Public design-system surface: tokens, themes and the theme runtime. */

export {
  DEFAULT_THEME_ID,
  LAYOUT,
  MYTUTOR_TOKENS,
  ROLES,
  SHARED_TOKENS,
  THEMES,
  THEME_IDS,
} from "./generated/tokens";
export type {
  MytutorTokenName,
  ThemeDefinition,
  ThemeId,
} from "./generated/tokens";
export { ANTD_THEMES } from "./generated/antd-themes";
export { A2UI_THEME } from "./a2ui-theme";
export { ThemeProvider, useTheme } from "./ThemeProvider";
export {
  applyRuntimeThemeStyles,
  getThemeDefinition,
  isKnownThemeId,
  themeHasDark,
} from "./runtime-core";
export {
  getAntdTokens,
  listThemes,
  registerTheme,
  themeFrameVars,
} from "./runtime";
export type { RegisterThemeResult, ThemeListing } from "./runtime";
export type {
  DarkMode,
  Gradient,
  PagePattern,
  ResolvedMode,
  ResolvedShape,
  ResolvedTheme,
  ShadowLayer,
} from "./theme-types";
