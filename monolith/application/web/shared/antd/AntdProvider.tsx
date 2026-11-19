"use client";

import { AntdRegistry } from "@ant-design/nextjs-registry";
import { App, ConfigProvider } from "antd";
import { useMemo, type ReactNode } from "react";

import { useTheme } from "@/shared/design/ThemeProvider";
import { antdThemeFor } from "@/shared/antd/theme";

/**
 * antd for the product route groups. The ConfigProvider theme follows the
 * active design theme and its resolved mode (light or dark), so antd controls
 * and our CSS-variable surfaces switch together. Styles are emitted inside an
 * antd CSS layer, so unlayered Tailwind utilities win. `App` supplies message
 * and notification hooks.
 */
export function AntdProvider({ children }: { children: ReactNode }) {
  const { themeId, resolvedMode } = useTheme();
  const config = useMemo(
    () => antdThemeFor(themeId, resolvedMode),
    [themeId, resolvedMode],
  );
  return (
    <AntdRegistry layer>
      <ConfigProvider theme={config}>
        <App>{children}</App>
      </ConfigProvider>
    </AntdRegistry>
  );
}
