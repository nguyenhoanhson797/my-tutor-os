'use client'

import { useMemo, type ReactNode } from 'react'
import { ConfigProvider } from '@/shared/ui/antd'
import { antdThemeFor } from '@/shared/antd/theme'
import { useTheme } from '@/shared/design/ThemeProvider'

/**
 * Settings stays outside AntdProvider on purpose: no style registry and no App wrapper.
 * Its antd-backed kit controls (Switch, Select, InputNumber) would still paint antd's
 * default blue and light popups in every theme, so this scope hands them the active
 * theme's tokens in light and dark. It renders no element.
 */
export function SettingsAntdScope({ children }: { children: ReactNode }) {
  const { themeId, resolvedMode } = useTheme()
  const theme = useMemo(() => antdThemeFor(themeId, resolvedMode), [themeId, resolvedMode])
  return <ConfigProvider theme={theme}>{children}</ConfigProvider>
}
