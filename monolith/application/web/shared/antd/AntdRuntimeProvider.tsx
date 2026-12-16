"use client";

import { AntdRegistry } from "@ant-design/nextjs-registry";
import { App, ConfigProvider } from "antd";
import { useMemo, type ReactNode } from "react";

import { useTheme } from "@/shared/design/ThemeProvider";
import { antdThemeFor } from "@/shared/antd/theme";

/**
 * The real antd runtime: registry, ConfigProvider theme and App message/notification
 * hooks. It is loaded lazily by `AntdProvider` so everyday routes never ship antd
 * in their initial graph; only heavy surfaces (the admin group) mount it.
 */
export function AntdRuntimeProvider({ children }: { children: ReactNode }) {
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
