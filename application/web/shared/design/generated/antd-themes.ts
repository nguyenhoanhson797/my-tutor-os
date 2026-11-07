/* eslint-disable */
/**
 * GENERATED FILE - do not edit by hand.
 * Source: shared/design/source/*.mjs and shared/design/themes/*.theme.json
 * Regenerate: npm run tokens:build
 */
import type { ThemeConfig } from "antd";
import type { ThemeId } from "./tokens";

/** antd ThemeConfig per built-in and mode. dark is null for a light-only theme. */
export const ANTD_THEMES: Record<ThemeId, { light: ThemeConfig; dark: ThemeConfig | null }> = {
  "mytutor": {
    "light": {
      "token": {
        "colorPrimary": "#7c3aed",
        "colorPrimaryHover": "#6d28d9",
        "colorPrimaryActive": "#5b21b6",
        "colorText": "#0f172a",
        "colorTextSecondary": "#475569",
        "colorTextTertiary": "#5b6b82",
        "colorTextQuaternary": "#5b6b82",
        "colorBgLayout": "#faf9ff",
        "colorBgContainer": "#ffffff",
        "colorBgElevated": "#ffffff",
        "colorBorder": "#e2e8f0",
        "colorBorderSecondary": "#eef2f7",
        "colorSuccess": "#047857",
        "colorWarning": "#b45309",
        "colorError": "#b91c1c",
        "colorInfo": "#2563eb",
        "colorLink": "#7c3aed",
        "colorLinkHover": "#6d28d9",
        "borderRadius": 10,
        "borderRadiusLG": 16,
        "borderRadiusSM": 8,
        "controlHeight": 36,
        "controlHeightSM": 32,
        "controlHeightLG": 44,
        "fontFamily": "var(--font-body), system-ui, sans-serif",
        "fontSize": 14,
        "boxShadow": "0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 20px -12px rgba(15, 23, 42, 0.18)",
        "boxShadowSecondary": "0 4px 6px -2px rgba(15, 23, 42, 0.05), 0 12px 24px -6px rgba(15, 23, 42, 0.10)"
      },
      "components": {
        "Button": {
          "controlHeight": 36,
          "controlHeightSM": 32,
          "controlHeightLG": 44,
          "borderRadius": 10,
          "borderRadiusSM": 8,
          "borderRadiusLG": 12,
          "fontWeight": 500,
          "primaryShadow": "none",
          "defaultShadow": "none",
          "dangerShadow": "none",
          "colorPrimary": "#7c3aed",
          "colorPrimaryHover": "#6d28d9",
          "colorPrimaryActive": "#5b21b6"
        },
        "Card": {
          "borderRadiusLG": 16,
          "paddingLG": 24,
          "colorBorderSecondary": "#eef2f7",
          "headerFontSize": 16,
          "headerHeight": 48
        },
        "Checkbox": {
          "borderRadiusSM": 4,
          "colorPrimary": "#7c3aed"
        },
        "Radio": {
          "colorPrimary": "#7c3aed"
        },
        "Switch": {
          "colorPrimary": "#7c3aed"
        },
        "Input": {
          "controlHeight": 36,
          "activeBorderColor": "#7c3aed",
          "hoverBorderColor": "#cbd5e1",
          "activeShadow": "0 0 0 3px #f5f3ff"
        },
        "InputNumber": {
          "controlHeight": 36,
          "activeBorderColor": "#7c3aed",
          "hoverBorderColor": "#cbd5e1",
          "activeShadow": "0 0 0 3px #f5f3ff"
        },
        "Select": {
          "controlHeight": 36,
          "optionSelectedBg": "#f5f3ff",
          "borderRadius": 10
        },
        "DatePicker": {
          "controlHeight": 36
        },
        "Tabs": {
          "inkBarColor": "#7c3aed",
          "itemSelectedColor": "#7c3aed",
          "itemHoverColor": "#6d28d9",
          "titleFontSize": 14
        },
        "Menu": {
          "itemSelectedBg": "#f5f3ff",
          "itemSelectedColor": "#5b21b6",
          "itemBorderRadius": 10,
          "itemHeight": 40,
          "itemHoverBg": "#f1f5f9",
          "itemHoverColor": "#0f172a"
        },
        "Tag": {
          "defaultBg": "#f8fafc",
          "borderRadiusSM": 999
        },
        "Modal": {
          "borderRadiusLG": 16,
          "titleFontSize": 17
        },
        "Drawer": {},
        "Progress": {
          "defaultColor": "#7c3aed",
          "remainingColor": "#f1f5f9"
        },
        "Table": {
          "headerBg": "#f8fafc",
          "borderRadius": 12
        },
        "Tooltip": {
          "borderRadius": 8,
          "colorBgSpotlight": "#1e293b"
        },
        "Segmented": {
          "itemSelectedBg": "#ffffff",
          "trackBg": "#f1f5f9",
          "borderRadius": 10
        },
        "Pagination": {
          "itemActiveBg": "#f5f3ff"
        },
        "Empty": {
          "colorTextDisabled": "#5b6b82"
        },
        "Alert": {
          "borderRadiusLG": 12
        },
        "Avatar": {
          "borderRadius": 999
        }
      }
    },
    "dark": {
      "token": {
        "colorPrimary": "#7c3aed",
        "colorPrimaryHover": "#6d28d9",
        "colorPrimaryActive": "#5b21b6",
        "colorText": "#f8fafc",
        "colorTextSecondary": "#cbd5e1",
        "colorTextTertiary": "#94a3b8",
        "colorTextQuaternary": "#94a3b8",
        "colorBgLayout": "#020617",
        "colorBgContainer": "#0f172a",
        "colorBgElevated": "#162033",
        "colorBorder": "#1e293b",
        "colorBorderSecondary": "#172133",
        "colorSuccess": "#34d399",
        "colorWarning": "#fbbf24",
        "colorError": "#f87171",
        "colorInfo": "#60a5fa",
        "colorLink": "#c4b5fd",
        "colorLinkHover": "#ddd6fe",
        "borderRadius": 10,
        "borderRadiusLG": 16,
        "borderRadiusSM": 8,
        "controlHeight": 36,
        "controlHeightSM": 32,
        "controlHeightLG": 44,
        "fontFamily": "var(--font-body), system-ui, sans-serif",
        "fontSize": 14,
        "boxShadow": "0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 20px -12px rgba(15, 23, 42, 0.18)",
        "boxShadowSecondary": "0 4px 6px -2px rgba(15, 23, 42, 0.05), 0 12px 24px -6px rgba(15, 23, 42, 0.10)",
        "colorLinkActive": "#c4b5fd",
        "colorPrimaryText": "#c4b5fd",
        "colorPrimaryTextHover": "#ddd6fe",
        "colorPrimaryTextActive": "#c4b5fd"
      },
      "components": {
        "Button": {
          "controlHeight": 36,
          "controlHeightSM": 32,
          "controlHeightLG": 44,
          "borderRadius": 10,
          "borderRadiusSM": 8,
          "borderRadiusLG": 12,
          "fontWeight": 500,
          "primaryShadow": "none",
          "defaultShadow": "none",
          "dangerShadow": "none",
          "colorPrimary": "#7c3aed",
          "colorPrimaryHover": "#6d28d9",
          "colorPrimaryActive": "#5b21b6"
        },
        "Card": {
          "borderRadiusLG": 16,
          "paddingLG": 24,
          "colorBorderSecondary": "#172133",
          "headerFontSize": 16,
          "headerHeight": 48
        },
        "Checkbox": {
          "borderRadiusSM": 4,
          "colorPrimary": "#7c3aed"
        },
        "Radio": {
          "colorPrimary": "#7c3aed"
        },
        "Switch": {
          "colorPrimary": "#7c3aed"
        },
        "Input": {
          "controlHeight": 36,
          "activeBorderColor": "#7c3aed",
          "hoverBorderColor": "#475569",
          "activeShadow": "0 0 0 3px #2e1065"
        },
        "InputNumber": {
          "controlHeight": 36,
          "activeBorderColor": "#7c3aed",
          "hoverBorderColor": "#475569",
          "activeShadow": "0 0 0 3px #2e1065"
        },
        "Select": {
          "controlHeight": 36,
          "optionSelectedBg": "#2e1065",
          "borderRadius": 10
        },
        "DatePicker": {
          "controlHeight": 36
        },
        "Tabs": {
          "inkBarColor": "#7c3aed",
          "itemSelectedColor": "#c4b5fd",
          "itemHoverColor": "#ddd6fe",
          "titleFontSize": 14,
          "itemActiveColor": "#c4b5fd"
        },
        "Menu": {
          "itemSelectedBg": "#2e1065",
          "itemSelectedColor": "#ddd6fe",
          "itemBorderRadius": 10,
          "itemHeight": 40,
          "itemHoverBg": "#1e293b",
          "itemHoverColor": "#f8fafc",
          "horizontalItemSelectedColor": "#c4b5fd",
          "horizontalItemHoverColor": "#ddd6fe"
        },
        "Tag": {
          "defaultBg": "#0b1222",
          "borderRadiusSM": 999
        },
        "Modal": {
          "borderRadiusLG": 16,
          "titleFontSize": 17
        },
        "Drawer": {},
        "Progress": {
          "defaultColor": "#7c3aed",
          "remainingColor": "#1e293b"
        },
        "Table": {
          "headerBg": "#0b1222",
          "borderRadius": 12
        },
        "Tooltip": {
          "borderRadius": 8,
          "colorBgSpotlight": "#334155"
        },
        "Segmented": {
          "itemSelectedBg": "#0f172a",
          "trackBg": "#1e293b",
          "borderRadius": 10
        },
        "Pagination": {
          "itemActiveBg": "#2e1065",
          "itemActiveColor": "#ddd6fe",
          "itemActiveColorHover": "#ddd6fe"
        },
        "Empty": {
          "colorTextDisabled": "#94a3b8"
        },
        "Alert": {
          "borderRadiusLG": 12
        },
        "Avatar": {
          "borderRadius": 999
        }
      }
    }
  },
  "mytutor-contrast": {
    "light": {
      "token": {
        "colorPrimary": "#5b21b6",
        "colorPrimaryHover": "#4c1d95",
        "colorPrimaryActive": "#2e1065",
        "colorText": "#000000",
        "colorTextSecondary": "#1f2937",
        "colorTextTertiary": "#374151",
        "colorTextQuaternary": "#374151",
        "colorBgLayout": "#ffffff",
        "colorBgContainer": "#ffffff",
        "colorBgElevated": "#ffffff",
        "colorBorder": "#4b5563",
        "colorBorderSecondary": "#6b7280",
        "colorSuccess": "#065f46",
        "colorWarning": "#92400e",
        "colorError": "#991b1b",
        "colorInfo": "#1e40af",
        "colorLink": "#5b21b6",
        "colorLinkHover": "#4c1d95",
        "borderRadius": 10,
        "borderRadiusLG": 16,
        "borderRadiusSM": 8,
        "controlHeight": 36,
        "controlHeightSM": 32,
        "controlHeightLG": 44,
        "fontFamily": "var(--font-body), system-ui, sans-serif",
        "fontSize": 14,
        "boxShadow": "0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 20px -12px rgba(15, 23, 42, 0.18)",
        "boxShadowSecondary": "0 4px 6px -2px rgba(15, 23, 42, 0.05), 0 12px 24px -6px rgba(15, 23, 42, 0.10)"
      },
      "components": {
        "Button": {
          "controlHeight": 36,
          "controlHeightSM": 32,
          "controlHeightLG": 44,
          "borderRadius": 10,
          "borderRadiusSM": 8,
          "borderRadiusLG": 12,
          "fontWeight": 500,
          "primaryShadow": "none",
          "defaultShadow": "none",
          "dangerShadow": "none",
          "colorPrimary": "#5b21b6",
          "colorPrimaryHover": "#4c1d95",
          "colorPrimaryActive": "#2e1065"
        },
        "Card": {
          "borderRadiusLG": 16,
          "paddingLG": 24,
          "colorBorderSecondary": "#6b7280",
          "headerFontSize": 16,
          "headerHeight": 48
        },
        "Checkbox": {
          "borderRadiusSM": 4,
          "colorPrimary": "#5b21b6"
        },
        "Radio": {
          "colorPrimary": "#5b21b6"
        },
        "Switch": {
          "colorPrimary": "#5b21b6"
        },
        "Input": {
          "controlHeight": 36,
          "activeBorderColor": "#5b21b6",
          "hoverBorderColor": "#1f2937",
          "activeShadow": "0 0 0 3px #ede9fe"
        },
        "InputNumber": {
          "controlHeight": 36,
          "activeBorderColor": "#5b21b6",
          "hoverBorderColor": "#1f2937",
          "activeShadow": "0 0 0 3px #ede9fe"
        },
        "Select": {
          "controlHeight": 36,
          "optionSelectedBg": "#ede9fe",
          "borderRadius": 10
        },
        "DatePicker": {
          "controlHeight": 36
        },
        "Tabs": {
          "inkBarColor": "#5b21b6",
          "itemSelectedColor": "#5b21b6",
          "itemHoverColor": "#4c1d95",
          "titleFontSize": 14
        },
        "Menu": {
          "itemSelectedBg": "#ede9fe",
          "itemSelectedColor": "#4c1d95",
          "itemBorderRadius": 10,
          "itemHeight": 40,
          "itemHoverBg": "#f2f4f7",
          "itemHoverColor": "#000000"
        },
        "Tag": {
          "defaultBg": "#f7f8fa",
          "borderRadiusSM": 999
        },
        "Modal": {
          "borderRadiusLG": 16,
          "titleFontSize": 17
        },
        "Drawer": {},
        "Progress": {
          "defaultColor": "#5b21b6",
          "remainingColor": "#f2f4f7"
        },
        "Table": {
          "headerBg": "#f7f8fa",
          "borderRadius": 12
        },
        "Tooltip": {
          "borderRadius": 8,
          "colorBgSpotlight": "#000000"
        },
        "Segmented": {
          "itemSelectedBg": "#ffffff",
          "trackBg": "#f2f4f7",
          "borderRadius": 10
        },
        "Pagination": {
          "itemActiveBg": "#ede9fe"
        },
        "Empty": {
          "colorTextDisabled": "#374151"
        },
        "Alert": {
          "borderRadiusLG": 12
        },
        "Avatar": {
          "borderRadius": 999
        }
      }
    },
    "dark": {
      "token": {
        "colorPrimary": "#6d28d9",
        "colorPrimaryHover": "#5b21b6",
        "colorPrimaryActive": "#4c1d95",
        "colorText": "#ffffff",
        "colorTextSecondary": "#e5e7eb",
        "colorTextTertiary": "#d1d5db",
        "colorTextQuaternary": "#d1d5db",
        "colorBgLayout": "#000000",
        "colorBgContainer": "#000000",
        "colorBgElevated": "#111111",
        "colorBorder": "#9ca3af",
        "colorBorderSecondary": "#6b7280",
        "colorSuccess": "#6ee7b7",
        "colorWarning": "#fcd34d",
        "colorError": "#fca5a5",
        "colorInfo": "#93c5fd",
        "colorLink": "#c4b5fd",
        "colorLinkHover": "#ffffff",
        "borderRadius": 10,
        "borderRadiusLG": 16,
        "borderRadiusSM": 8,
        "controlHeight": 36,
        "controlHeightSM": 32,
        "controlHeightLG": 44,
        "fontFamily": "var(--font-body), system-ui, sans-serif",
        "fontSize": 14,
        "boxShadow": "0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 20px -12px rgba(15, 23, 42, 0.18)",
        "boxShadowSecondary": "0 4px 6px -2px rgba(15, 23, 42, 0.05), 0 12px 24px -6px rgba(15, 23, 42, 0.10)",
        "colorLinkActive": "#c4b5fd",
        "colorPrimaryText": "#c4b5fd",
        "colorPrimaryTextHover": "#ffffff",
        "colorPrimaryTextActive": "#c4b5fd"
      },
      "components": {
        "Button": {
          "controlHeight": 36,
          "controlHeightSM": 32,
          "controlHeightLG": 44,
          "borderRadius": 10,
          "borderRadiusSM": 8,
          "borderRadiusLG": 12,
          "fontWeight": 500,
          "primaryShadow": "none",
          "defaultShadow": "none",
          "dangerShadow": "none",
          "colorPrimary": "#6d28d9",
          "colorPrimaryHover": "#5b21b6",
          "colorPrimaryActive": "#4c1d95"
        },
        "Card": {
          "borderRadiusLG": 16,
          "paddingLG": 24,
          "colorBorderSecondary": "#6b7280",
          "headerFontSize": 16,
          "headerHeight": 48
        },
        "Checkbox": {
          "borderRadiusSM": 4,
          "colorPrimary": "#6d28d9"
        },
        "Radio": {
          "colorPrimary": "#6d28d9"
        },
        "Switch": {
          "colorPrimary": "#6d28d9"
        },
        "Input": {
          "controlHeight": 36,
          "activeBorderColor": "#6d28d9",
          "hoverBorderColor": "#d1d5db",
          "activeShadow": "0 0 0 3px #2e1065"
        },
        "InputNumber": {
          "controlHeight": 36,
          "activeBorderColor": "#6d28d9",
          "hoverBorderColor": "#d1d5db",
          "activeShadow": "0 0 0 3px #2e1065"
        },
        "Select": {
          "controlHeight": 36,
          "optionSelectedBg": "#2e1065",
          "borderRadius": 10
        },
        "DatePicker": {
          "controlHeight": 36
        },
        "Tabs": {
          "inkBarColor": "#6d28d9",
          "itemSelectedColor": "#c4b5fd",
          "itemHoverColor": "#ffffff",
          "titleFontSize": 14,
          "itemActiveColor": "#c4b5fd"
        },
        "Menu": {
          "itemSelectedBg": "#2e1065",
          "itemSelectedColor": "#ffffff",
          "itemBorderRadius": 10,
          "itemHeight": 40,
          "itemHoverBg": "#1a1a1a",
          "itemHoverColor": "#ffffff",
          "horizontalItemSelectedColor": "#c4b5fd",
          "horizontalItemHoverColor": "#ffffff"
        },
        "Tag": {
          "defaultBg": "#0a0a0a",
          "borderRadiusSM": 999
        },
        "Modal": {
          "borderRadiusLG": 16,
          "titleFontSize": 17
        },
        "Drawer": {},
        "Progress": {
          "defaultColor": "#6d28d9",
          "remainingColor": "#1a1a1a"
        },
        "Table": {
          "headerBg": "#0a0a0a",
          "borderRadius": 12
        },
        "Tooltip": {
          "borderRadius": 8,
          "colorBgSpotlight": "#262626"
        },
        "Segmented": {
          "itemSelectedBg": "#000000",
          "trackBg": "#1a1a1a",
          "borderRadius": 10
        },
        "Pagination": {
          "itemActiveBg": "#2e1065",
          "itemActiveColor": "#ffffff",
          "itemActiveColorHover": "#ffffff"
        },
        "Empty": {
          "colorTextDisabled": "#d1d5db"
        },
        "Alert": {
          "borderRadiusLG": 12
        },
        "Avatar": {
          "borderRadius": 999
        }
      }
    }
  }
};
