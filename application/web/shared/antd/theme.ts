import type { ThemeConfig } from "antd";

import { ANTD_THEMES } from "@/shared/design/generated/antd-themes";
import { DEFAULT_THEME_ID, type ThemeId } from "@/shared/design/generated/tokens";

/**
 * antd theme for the product. Values are generated from the same semantic
 * tokens as the CSS variables (`shared/design/source`), so antd and the app
 * cannot drift. Prefer `antdThemeFor(activeTheme)` over the default export when
 * a ConfigProvider can read the active theme.
 */
export const mytutorAntdTheme: ThemeConfig = ANTD_THEMES[DEFAULT_THEME_ID].light;

/**
 * Light antd config for a theme. Dark configs are not wired yet (the product is
 * light-only until the dark-mode task), so this always returns the light one.
 */
export function antdThemeFor(themeId: ThemeId): ThemeConfig {
  return (ANTD_THEMES[themeId] ?? ANTD_THEMES[DEFAULT_THEME_ID]).light;
}

export { ANTD_THEMES };
