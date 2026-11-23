import { theme as antdTheme, type ThemeConfig } from "antd";

import { ANTD_THEMES } from "@/shared/design/generated/antd-themes";
import { DEFAULT_THEME_ID } from "@/shared/design/generated/tokens";
import {
  getAntdTokens,
  isKnownThemeId,
  themeHasDark,
} from "@/shared/design/runtime";
import type { ResolvedMode } from "@/shared/design/theme-types";

/**
 * MyTutorOS antd theme, pinned to the `mytutor` built-in (not the default, which
 * is pop). Values are generated from the same semantic tokens as the CSS
 * variables (`shared/design/source`), so antd and the app cannot drift. Prefer
 * `antdThemeFor(activeTheme, mode)` when a ConfigProvider can read the active theme.
 */
export const mytutorAntdTheme: ThemeConfig = ANTD_THEMES.mytutor.light;

/**
 * antd ThemeConfig for a theme in a mode. Dark adds antd's dark algorithm on top
 * of the dark tokens. A theme without a dark set, and an unknown id, fall back
 * to the default theme's light config.
 */
export function antdThemeFor(themeId: string, mode: ResolvedMode): ThemeConfig {
  const id = isKnownThemeId(themeId) ? themeId : DEFAULT_THEME_ID;
  const effective: ResolvedMode = mode === "dark" && themeHasDark(id) ? "dark" : "light";
  const tokens = (getAntdTokens(id, effective) ??
    getAntdTokens(DEFAULT_THEME_ID, "light")) as ThemeConfig;
  return effective === "dark" ? { ...tokens, algorithm: antdTheme.darkAlgorithm } : tokens;
}

export { ANTD_THEMES };
