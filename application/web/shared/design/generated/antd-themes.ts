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
  "pop": {
    "light": {
      "token": {
        "colorPrimary": "#feb4f7",
        "colorPrimaryHover": "#e9a1e3",
        "colorPrimaryActive": "#d98cd2",
        "colorText": "#060606",
        "colorTextSecondary": "#4d4d4d",
        "colorTextTertiary": "#636363",
        "colorTextQuaternary": "#636363",
        "colorBgLayout": "#fdfdfd",
        "colorBgContainer": "#ffffff",
        "colorBgElevated": "#ffffff",
        "colorBorder": "#cecece",
        "colorBorderSecondary": "#dedede",
        "colorSuccess": "#037e48",
        "colorWarning": "#9a6600",
        "colorError": "#ce262f",
        "colorInfo": "#206db0",
        "colorLink": "#a3195b",
        "colorLinkHover": "#a3195b",
        "borderRadius": 6,
        "borderRadiusLG": 12,
        "borderRadiusSM": 4,
        "controlHeight": 36,
        "controlHeightSM": 32,
        "controlHeightLG": 44,
        "fontFamily": "var(--font-body), system-ui, sans-serif",
        "fontSize": 14,
        "boxShadow": "none",
        "boxShadowSecondary": "4px 4px 0 #060606",
        "colorPrimaryText": "#a3195b",
        "colorPrimaryTextHover": "#a3195b",
        "colorPrimaryTextActive": "#a3195b"
      },
      "components": {
        "Button": {
          "controlHeight": 36,
          "controlHeightSM": 32,
          "controlHeightLG": 44,
          "borderRadius": 6,
          "borderRadiusSM": 4,
          "borderRadiusLG": 8,
          "fontWeight": 500,
          "primaryShadow": "none",
          "defaultShadow": "none",
          "dangerShadow": "none",
          "colorPrimary": "#feb4f7",
          "colorPrimaryHover": "#e9a1e3",
          "colorPrimaryActive": "#d98cd2",
          "primaryColor": "#060606"
        },
        "Card": {
          "borderRadiusLG": 12,
          "paddingLG": 24,
          "colorBorderSecondary": "#dedede",
          "headerFontSize": 16,
          "headerHeight": 48
        },
        "Checkbox": {
          "borderRadiusSM": 4,
          "colorPrimary": "#feb4f7"
        },
        "Radio": {
          "colorPrimary": "#feb4f7",
          "buttonSolidCheckedColor": "#060606"
        },
        "Switch": {
          "colorPrimary": "#feb4f7"
        },
        "Input": {
          "controlHeight": 36,
          "activeBorderColor": "#feb4f7",
          "hoverBorderColor": "#868686",
          "activeShadow": "0 0 0 3px #ffe5fc"
        },
        "InputNumber": {
          "controlHeight": 36,
          "activeBorderColor": "#feb4f7",
          "hoverBorderColor": "#868686",
          "activeShadow": "0 0 0 3px #ffe5fc"
        },
        "Select": {
          "controlHeight": 36,
          "optionSelectedBg": "#ffe5fc",
          "borderRadius": 6
        },
        "DatePicker": {
          "controlHeight": 36
        },
        "Tabs": {
          "inkBarColor": "#feb4f7",
          "itemSelectedColor": "#a3195b",
          "itemHoverColor": "#a3195b",
          "titleFontSize": 14
        },
        "Menu": {
          "itemSelectedBg": "#ffe5fc",
          "itemSelectedColor": "#a3195b",
          "itemBorderRadius": 6,
          "itemHeight": 40,
          "itemHoverBg": "#eeeffa",
          "itemHoverColor": "#060606"
        },
        "Tag": {
          "defaultBg": "#fbf8ca",
          "borderRadiusSM": 999
        },
        "Modal": {
          "borderRadiusLG": 12,
          "titleFontSize": 17
        },
        "Drawer": {},
        "Progress": {
          "defaultColor": "#feb4f7",
          "remainingColor": "#eeeffa"
        },
        "Table": {
          "headerBg": "#fbf8ca",
          "borderRadius": 8
        },
        "Tooltip": {
          "borderRadius": 4,
          "colorBgSpotlight": "#060606"
        },
        "Segmented": {
          "itemSelectedBg": "#ffffff",
          "trackBg": "#eeeffa",
          "borderRadius": 6
        },
        "Pagination": {
          "itemActiveBg": "#ffe5fc",
          "itemActiveColor": "#a3195b",
          "itemActiveColorHover": "#a3195b"
        },
        "Empty": {
          "colorTextDisabled": "#636363"
        },
        "Alert": {
          "borderRadiusLG": 8
        },
        "Avatar": {
          "borderRadius": 999
        }
      }
    },
    "dark": {
      "token": {
        "colorPrimary": "#f5b3dc",
        "colorPrimaryHover": "#eaa6d2",
        "colorPrimaryActive": "#d88bbd",
        "colorText": "#f5f3f7",
        "colorTextSecondary": "#c9c4d0",
        "colorTextTertiary": "#a7a1b2",
        "colorTextQuaternary": "#a7a1b2",
        "colorBgLayout": "#16141a",
        "colorBgContainer": "#201d26",
        "colorBgElevated": "#2a2632",
        "colorBorder": "#3a3542",
        "colorBorderSecondary": "#2e2a36",
        "colorSuccess": "#6ee7b0",
        "colorWarning": "#fde68a",
        "colorError": "#fca5a5",
        "colorInfo": "#93c5fd",
        "colorLink": "#f7c6e4",
        "colorLinkHover": "#f7c6e4",
        "borderRadius": 6,
        "borderRadiusLG": 12,
        "borderRadiusSM": 4,
        "controlHeight": 36,
        "controlHeightSM": 32,
        "controlHeightLG": 44,
        "fontFamily": "var(--font-body), system-ui, sans-serif",
        "fontSize": 14,
        "boxShadow": "none",
        "boxShadowSecondary": "4px 4px 0 #f2f2f2",
        "colorLinkActive": "#f7c6e4",
        "colorPrimaryText": "#f7c6e4",
        "colorPrimaryTextHover": "#f7c6e4",
        "colorPrimaryTextActive": "#f7c6e4"
      },
      "components": {
        "Button": {
          "controlHeight": 36,
          "controlHeightSM": 32,
          "controlHeightLG": 44,
          "borderRadius": 6,
          "borderRadiusSM": 4,
          "borderRadiusLG": 8,
          "fontWeight": 500,
          "primaryShadow": "none",
          "defaultShadow": "none",
          "dangerShadow": "none",
          "colorPrimary": "#f5b3dc",
          "colorPrimaryHover": "#eaa6d2",
          "colorPrimaryActive": "#d88bbd",
          "primaryColor": "#16141a",
          "dangerColor": "#16141a"
        },
        "Card": {
          "borderRadiusLG": 12,
          "paddingLG": 24,
          "colorBorderSecondary": "#2e2a36",
          "headerFontSize": 16,
          "headerHeight": 48
        },
        "Checkbox": {
          "borderRadiusSM": 4,
          "colorPrimary": "#f5b3dc"
        },
        "Radio": {
          "colorPrimary": "#f5b3dc",
          "buttonSolidCheckedColor": "#16141a"
        },
        "Switch": {
          "colorPrimary": "#f5b3dc"
        },
        "Input": {
          "controlHeight": 36,
          "activeBorderColor": "#f5b3dc",
          "hoverBorderColor": "#5b5566",
          "activeShadow": "0 0 0 3px #3a1f2f"
        },
        "InputNumber": {
          "controlHeight": 36,
          "activeBorderColor": "#f5b3dc",
          "hoverBorderColor": "#5b5566",
          "activeShadow": "0 0 0 3px #3a1f2f"
        },
        "Select": {
          "controlHeight": 36,
          "optionSelectedBg": "#3a1f2f",
          "borderRadius": 6
        },
        "DatePicker": {
          "controlHeight": 36
        },
        "Tabs": {
          "inkBarColor": "#f5b3dc",
          "itemSelectedColor": "#f7c6e4",
          "itemHoverColor": "#f7c6e4",
          "titleFontSize": 14,
          "itemActiveColor": "#f7c6e4"
        },
        "Menu": {
          "itemSelectedBg": "#3a1f2f",
          "itemSelectedColor": "#f7c6e4",
          "itemBorderRadius": 6,
          "itemHeight": 40,
          "itemHoverBg": "#2a2632",
          "itemHoverColor": "#f5f3f7",
          "horizontalItemSelectedColor": "#f7c6e4",
          "horizontalItemHoverColor": "#f7c6e4"
        },
        "Tag": {
          "defaultBg": "#252213",
          "borderRadiusSM": 999
        },
        "Modal": {
          "borderRadiusLG": 12,
          "titleFontSize": 17
        },
        "Drawer": {},
        "Progress": {
          "defaultColor": "#f5b3dc",
          "remainingColor": "#2a2632"
        },
        "Table": {
          "headerBg": "#252213",
          "borderRadius": 8
        },
        "Tooltip": {
          "borderRadius": 4,
          "colorBgSpotlight": "#2a2632"
        },
        "Segmented": {
          "itemSelectedBg": "#f2f2f2",
          "trackBg": "#2a2632",
          "borderRadius": 6,
          "itemColor": "#c9c4d0",
          "itemSelectedColor": "#16141a"
        },
        "Pagination": {
          "itemActiveBg": "#3a1f2f",
          "itemActiveColor": "#f7c6e4",
          "itemActiveColorHover": "#f7c6e4"
        },
        "Empty": {
          "colorTextDisabled": "#a7a1b2"
        },
        "Alert": {
          "borderRadiusLG": 8
        },
        "Avatar": {
          "borderRadius": 999
        },
        "Badge": {
          "badgeTextColor": "#16141a"
        }
      }
    }
  },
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
          "colorPrimaryActive": "#5b21b6",
          "dangerColor": "#0f172a"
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
          "itemSelectedBg": "#f1f5f9",
          "trackBg": "#1e293b",
          "borderRadius": 10,
          "itemColor": "#cbd5e1",
          "itemSelectedColor": "#0f172a"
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
        },
        "Badge": {
          "badgeTextColor": "#0f172a"
        }
      }
    }
  },
  "friendly": {
    "light": {
      "token": {
        "colorPrimary": "#555de3",
        "colorPrimaryHover": "#4446cb",
        "colorPrimaryActive": "#3738ac",
        "colorText": "#161929",
        "colorTextSecondary": "#5d6174",
        "colorTextTertiary": "#6c7184",
        "colorTextQuaternary": "#6c7184",
        "colorBgLayout": "#fdfaf4",
        "colorBgContainer": "#ffffff",
        "colorBgElevated": "#ffffff",
        "colorBorder": "#dcdde8",
        "colorBorderSecondary": "#e2e4ef",
        "colorSuccess": "#03804a",
        "colorWarning": "#a26000",
        "colorError": "#d1272f",
        "colorInfo": "#2170b4",
        "colorLink": "#555de3",
        "colorLinkHover": "#4446cb",
        "borderRadius": 12,
        "borderRadiusLG": 20,
        "borderRadiusSM": 8,
        "controlHeight": 36,
        "controlHeightSM": 32,
        "controlHeightLG": 44,
        "fontFamily": "var(--font-body), system-ui, sans-serif",
        "fontSize": 14,
        "boxShadow": "none",
        "boxShadowSecondary": "0 4px 12px rgba(38, 44, 71, 0.08)"
      },
      "components": {
        "Button": {
          "controlHeight": 36,
          "controlHeightSM": 32,
          "controlHeightLG": 44,
          "borderRadius": 12,
          "borderRadiusSM": 8,
          "borderRadiusLG": 14,
          "fontWeight": 500,
          "primaryShadow": "none",
          "defaultShadow": "none",
          "dangerShadow": "none",
          "colorPrimary": "#555de3",
          "colorPrimaryHover": "#4446cb",
          "colorPrimaryActive": "#3738ac"
        },
        "Card": {
          "borderRadiusLG": 20,
          "paddingLG": 24,
          "colorBorderSecondary": "#e2e4ef",
          "headerFontSize": 16,
          "headerHeight": 48
        },
        "Checkbox": {
          "borderRadiusSM": 4,
          "colorPrimary": "#555de3"
        },
        "Radio": {
          "colorPrimary": "#555de3"
        },
        "Switch": {
          "colorPrimary": "#555de3"
        },
        "Input": {
          "controlHeight": 36,
          "activeBorderColor": "#555de3",
          "hoverBorderColor": "#b9bcd1",
          "activeShadow": "0 0 0 3px #fddb7c"
        },
        "InputNumber": {
          "controlHeight": 36,
          "activeBorderColor": "#555de3",
          "hoverBorderColor": "#b9bcd1",
          "activeShadow": "0 0 0 3px #fddb7c"
        },
        "Select": {
          "controlHeight": 36,
          "optionSelectedBg": "#fddb7c",
          "borderRadius": 12
        },
        "DatePicker": {
          "controlHeight": 36
        },
        "Tabs": {
          "inkBarColor": "#555de3",
          "itemSelectedColor": "#555de3",
          "itemHoverColor": "#4446cb",
          "titleFontSize": 14
        },
        "Menu": {
          "itemSelectedBg": "#fddb7c",
          "itemSelectedColor": "#844100",
          "itemBorderRadius": 12,
          "itemHeight": 40,
          "itemHoverBg": "#eeeffa",
          "itemHoverColor": "#161929"
        },
        "Tag": {
          "defaultBg": "#eeeffa",
          "borderRadiusSM": 999
        },
        "Modal": {
          "borderRadiusLG": 20,
          "titleFontSize": 17
        },
        "Drawer": {},
        "Progress": {
          "defaultColor": "#555de3",
          "remainingColor": "#eeeffa"
        },
        "Table": {
          "headerBg": "#eeeffa",
          "borderRadius": 14
        },
        "Tooltip": {
          "borderRadius": 8,
          "colorBgSpotlight": "#262c47"
        },
        "Segmented": {
          "itemSelectedBg": "#ffffff",
          "trackBg": "#eeeffa",
          "borderRadius": 12
        },
        "Pagination": {
          "itemActiveBg": "#fddb7c",
          "itemActiveColor": "#844100",
          "itemActiveColorHover": "#844100"
        },
        "Empty": {
          "colorTextDisabled": "#6c7184"
        },
        "Alert": {
          "borderRadiusLG": 14
        },
        "Avatar": {
          "borderRadius": 999
        }
      }
    },
    "dark": {
      "token": {
        "colorPrimary": "#5b52e0",
        "colorPrimaryHover": "#8a84ff",
        "colorPrimaryActive": "#5b52d6",
        "colorText": "#f4f1ff",
        "colorTextSecondary": "#c9c4ea",
        "colorTextTertiary": "#a9a3d6",
        "colorTextQuaternary": "#a9a3d6",
        "colorBgLayout": "#14122b",
        "colorBgContainer": "#1d1a3a",
        "colorBgElevated": "#26234a",
        "colorBorder": "#3a3566",
        "colorBorderSecondary": "#2e2a55",
        "colorSuccess": "#6ee7a8",
        "colorWarning": "#ffd166",
        "colorError": "#ff8a8a",
        "colorInfo": "#8fc3ff",
        "colorLink": "#c4bfff",
        "colorLinkHover": "#e0dcff",
        "borderRadius": 12,
        "borderRadiusLG": 20,
        "borderRadiusSM": 8,
        "controlHeight": 36,
        "controlHeightSM": 32,
        "controlHeightLG": 44,
        "fontFamily": "var(--font-body), system-ui, sans-serif",
        "fontSize": 14,
        "boxShadow": "none",
        "boxShadowSecondary": "0 4px 12px rgba(75, 69, 144, 0.08)",
        "colorLinkActive": "#c4bfff",
        "colorPrimaryText": "#c4bfff",
        "colorPrimaryTextHover": "#e0dcff",
        "colorPrimaryTextActive": "#c4bfff"
      },
      "components": {
        "Button": {
          "controlHeight": 36,
          "controlHeightSM": 32,
          "controlHeightLG": 44,
          "borderRadius": 12,
          "borderRadiusSM": 8,
          "borderRadiusLG": 14,
          "fontWeight": 500,
          "primaryShadow": "none",
          "defaultShadow": "none",
          "dangerShadow": "none",
          "colorPrimary": "#5b52e0",
          "colorPrimaryHover": "#8a84ff",
          "colorPrimaryActive": "#5b52d6",
          "dangerColor": "#14122b"
        },
        "Card": {
          "borderRadiusLG": 20,
          "paddingLG": 24,
          "colorBorderSecondary": "#2e2a55",
          "headerFontSize": 16,
          "headerHeight": 48
        },
        "Checkbox": {
          "borderRadiusSM": 4,
          "colorPrimary": "#5b52e0"
        },
        "Radio": {
          "colorPrimary": "#5b52e0"
        },
        "Switch": {
          "colorPrimary": "#5b52e0"
        },
        "Input": {
          "controlHeight": 36,
          "activeBorderColor": "#5b52e0",
          "hoverBorderColor": "#5b5490",
          "activeShadow": "0 0 0 3px #2e2a66"
        },
        "InputNumber": {
          "controlHeight": 36,
          "activeBorderColor": "#5b52e0",
          "hoverBorderColor": "#5b5490",
          "activeShadow": "0 0 0 3px #2e2a66"
        },
        "Select": {
          "controlHeight": 36,
          "optionSelectedBg": "#2e2a66",
          "borderRadius": 12
        },
        "DatePicker": {
          "controlHeight": 36
        },
        "Tabs": {
          "inkBarColor": "#5b52e0",
          "itemSelectedColor": "#c4bfff",
          "itemHoverColor": "#e0dcff",
          "titleFontSize": 14,
          "itemActiveColor": "#c4bfff"
        },
        "Menu": {
          "itemSelectedBg": "#2e2a66",
          "itemSelectedColor": "#e0dcff",
          "itemBorderRadius": 12,
          "itemHeight": 40,
          "itemHoverBg": "#2a2650",
          "itemHoverColor": "#f4f1ff",
          "horizontalItemSelectedColor": "#c4bfff",
          "horizontalItemHoverColor": "#e0dcff"
        },
        "Tag": {
          "defaultBg": "#231f45",
          "borderRadiusSM": 999
        },
        "Modal": {
          "borderRadiusLG": 20,
          "titleFontSize": 17
        },
        "Drawer": {},
        "Progress": {
          "defaultColor": "#5b52e0",
          "remainingColor": "#2a2650"
        },
        "Table": {
          "headerBg": "#231f45",
          "borderRadius": 14
        },
        "Tooltip": {
          "borderRadius": 8,
          "colorBgSpotlight": "#4b4590"
        },
        "Segmented": {
          "itemSelectedBg": "#f4f1ff",
          "trackBg": "#2a2650",
          "borderRadius": 12,
          "itemColor": "#c9c4ea",
          "itemSelectedColor": "#14122b"
        },
        "Pagination": {
          "itemActiveBg": "#2e2a66",
          "itemActiveColor": "#e0dcff",
          "itemActiveColorHover": "#e0dcff"
        },
        "Empty": {
          "colorTextDisabled": "#a9a3d6"
        },
        "Alert": {
          "borderRadiusLG": 14
        },
        "Avatar": {
          "borderRadius": 999
        },
        "Badge": {
          "badgeTextColor": "#14122b"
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
          "colorPrimaryActive": "#4c1d95",
          "dangerColor": "#000000"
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
          "itemSelectedBg": "#ffffff",
          "trackBg": "#1a1a1a",
          "borderRadius": 10,
          "itemColor": "#e5e7eb",
          "itemSelectedColor": "#000000"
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
        },
        "Badge": {
          "badgeTextColor": "#000000"
        }
      }
    }
  }
};
