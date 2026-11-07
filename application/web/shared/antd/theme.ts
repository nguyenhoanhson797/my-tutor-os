import type { ThemeConfig } from "antd";

import { ANTD_THEMES } from "@/shared/design/generated/antd-themes";
import { DEFAULT_THEME_ID, type ThemeId } from "@/shared/design/generated/tokens";

/**
 * MyTutorOS antd theme, pinned to the `mytutor` built-in (not the default, which
 * is pop). Values are generated from the same semantic tokens as the CSS
 * variables (`shared/design/source`), so antd and the app cannot drift. Prefer
 * `antdThemeFor(activeTheme)` when a ConfigProvider can read the active theme.
 */
export const mytutorAntdTheme: ThemeConfig = ANTD_THEMES.mytutor.light;

/**
 * Light antd config for a theme. Dark configs are not wired yet (the product is
 * light-only until the dark-mode task), so this always returns the light one.
 */
export function antdThemeFor(themeId: ThemeId): ThemeConfig {
  return (ANTD_THEMES[themeId] ?? ANTD_THEMES[DEFAULT_THEME_ID]).light;
}

export { ANTD_THEMES };
