/**
 * Pure generators for the design-system artifacts. No IO here; the CLI in
 * scripts/build-tokens.mjs writes the output.
 */

import {
  breakpoints,
  layout,
  motion,
  palette,
  radii,
  shadows,
  typography,
  zIndex,
} from "./primitives.mjs";
import {
  CONTRAST_PAIRS,
  DEFAULT_THEME_ID,
  LEGACY_ALIASES,
  SEMANTIC_ROLES,
  themes,
} from "./themes.mjs";

const BANNER = `/* eslint-disable */
/**
 * GENERATED FILE - do not edit by hand.
 * Source: shared/design/source/*.mjs
 * Regenerate: npm run tokens:build
 */
`;

export const SHARED = {
  typography,
  radii,
  shadows,
  motion,
  layout,
  breakpoints,
  zIndex,
};

function cssValue(value) {
  return String(value).replace(/\s+/g, " ").trim();
}

function cssVarNameGroup(key, prefix) {
  return `--${prefix}-${key}`;
}

/**
 * Shared (theme-independent) variables plus the legacy alias contract.
 * Aliases point at role variables so a theme switch updates them everywhere.
 */
function sharedCss() {
  const lines = [];
  lines.push(":root {");
  lines.push("  color-scheme: light;");
  for (const [key, value] of Object.entries(typography.fontFamily)) {
    lines.push(`  --family-${key}: ${value};`);
  }
  for (const [key, value] of Object.entries(typography.fontSize)) {
    lines.push(`  --text-${key}: ${value[0]};`);
    lines.push(`  --text-${key}-line: ${value[1]};`);
    lines.push(`  --text-${key}-tracking: ${value[2]};`);
  }
  for (const [key, value] of Object.entries(typography.fontWeight)) {
    lines.push(`  --weight-${key}: ${value};`);
  }
  for (const [key, value] of Object.entries(radii)) {
    lines.push(`  --radius-${key}: ${value};`);
  }
  for (const [key, value] of Object.entries(shadows)) {
    lines.push(`  --shadow-${key}: ${cssValue(value)};`);
  }
  for (const [key, value] of Object.entries(motion)) {
    lines.push(`  --motion-${key}: ${value};`);
  }
  for (const [key, value] of Object.entries(layout)) {
    const name = key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
    lines.push(`  --layout-${name}: ${value};`);
  }
  for (const [key, value] of Object.entries(breakpoints)) {
    lines.push(`  --breakpoint-${key}: ${value};`);
  }
  for (const [key, value] of Object.entries(zIndex)) {
    lines.push(`  --z-${key}: ${value};`);
  }
  // Legacy aliases: resolved at the element, so theme blocks override them.
  // Skip aliases that name a token defined above (`--shadow-card`,
  // `--gradient-hero`) - re-declaring them would self-reference.
  for (const [alias, target] of Object.entries(LEGACY_ALIASES)) {
    if (alias === target) continue;
    lines.push(`  ${alias}: ${target.startsWith("--") ? `var(${target})` : target};`);
  }
  lines.push("}");
  return lines.join("\n");
}

function themeCss(theme, index) {
  const selectors =
    index === 0
      ? `:root, :root[data-theme="${theme.id}"], :root.theme-mytutor`
      : `:root[data-theme="${theme.id}"]`;
  const lines = [`${selectors} {`, `  color-scheme: ${theme.colorScheme};`];
  for (const [role, cssVar] of Object.entries(SEMANTIC_ROLES)) {
    lines.push(`  ${cssVar}: ${cssValue(theme.roles[role])};`);
  }
  lines.push("}");
  return lines.join("\n");
}

export function buildCss() {
  return [
    BANNER,
    "/* Theme-independent scale, layout and legacy alias contract. */",
    sharedCss(),
    "",
    "/* Theme blocks. Switch by setting data-theme on <html>. */",
    ...themes.map((theme, index) => themeCss(theme, index)),
    "",
  ].join("\n");
}

function resolveRole(roles, name) {
  return roles[name];
}

function legacyValues(theme) {
  const values = {};
  for (const [alias, target] of Object.entries(LEGACY_ALIASES)) {
    if (target.startsWith("--")) {
      const role = Object.entries(SEMANTIC_ROLES).find(([, cssVar]) => cssVar === target)?.[0];
      if (role) {
        values[alias] = theme.roles[role];
        continue;
      }
      const shared = target.match(/^--(radius|shadow|motion|text|weight|family)-(.+)$/);
      if (shared) {
        const [, group, key] = shared;
        const source =
          group === "radius" ? radii[key] : group === "shadow" ? shadows[key] : undefined;
        if (source) values[alias] = source;
        continue;
      }
    } else {
      values[alias] = target;
    }
  }
  return values;
}

function themeRecord(theme) {
  const cssVars = {};
  for (const [role, cssVar] of Object.entries(SEMANTIC_ROLES)) {
    cssVars[cssVar] = theme.roles[role];
  }
  Object.assign(cssVars, legacyValues(theme));
  return {
    id: theme.id,
    label: theme.label,
    description: theme.description,
    colorScheme: theme.colorScheme,
    roles: theme.roles,
    cssVars,
  };
}

export function buildTokensTs() {
  const records = {};
  for (const theme of themes) records[theme.id] = themeRecord(theme);
  const defaultTheme = records[DEFAULT_THEME_ID];
  return `${BANNER}/** Every selectable theme, in picker order. */
export const THEME_IDS = ${JSON.stringify(themes.map(theme => theme.id))} as const;
export type ThemeId = (typeof THEME_IDS)[number];

export const DEFAULT_THEME_ID = ${JSON.stringify(DEFAULT_THEME_ID)} as const;

/** Semantic role name -> CSS custom property. */
export const ROLE_VARS = ${JSON.stringify(SEMANTIC_ROLES, null, 2)} as const;

export type ThemeDefinition = {
  id: string;
  label: string;
  description: string;
  colorScheme: "light" | "dark";
  roles: Record<string, string>;
  cssVars: Record<string, string>;
};

export const THEMES = ${JSON.stringify(records, null, 2)} as const satisfies Record<
  ThemeId,
  ThemeDefinition
>;

/** Default theme roles, keyed by semantic name. */
export const ROLES = THEMES[DEFAULT_THEME_ID].roles;

/** Default theme values, keyed by CSS custom property (roles + legacy aliases). */
export const MYTUTOR_TOKENS = THEMES[DEFAULT_THEME_ID].cssVars;
export type MytutorTokenName = keyof typeof MYTUTOR_TOKENS;

/** Theme-independent scale and layout contract. */
export const SHARED_TOKENS = ${JSON.stringify(SHARED, null, 2)} as const;

/** Layout landmarks asserted by the fidelity tests. */
export const LAYOUT = ${JSON.stringify(layout, null, 2)} as const;
`;
}

function antdComponents(roles) {
  return {
    Button: {
      controlHeight: 36,
      controlHeightSM: 32,
      controlHeightLG: 44,
      borderRadius: 10,
      borderRadiusSM: 8,
      borderRadiusLG: 12,
      fontWeight: 500,
      primaryShadow: "none",
      defaultShadow: "none",
      dangerShadow: "none",
      colorPrimary: roles.brand,
      colorPrimaryHover: roles.brandHover,
      colorPrimaryActive: roles.brandStrong,
    },
    Card: {
      borderRadiusLG: 16,
      paddingLG: 24,
      colorBorderSecondary: roles.borderSubtle,
      headerFontSize: 16,
      headerHeight: 48,
    },
    Checkbox: { borderRadiusSM: 4, colorPrimary: roles.brand },
    Radio: { colorPrimary: roles.brand },
    Switch: { colorPrimary: roles.brand },
    Input: {
      controlHeight: 36,
      activeBorderColor: roles.brand,
      hoverBorderColor: roles.borderStrong,
      activeShadow: `0 0 0 3px ${roles.brandSoft}`,
    },
    InputNumber: {
      controlHeight: 36,
      activeBorderColor: roles.brand,
      hoverBorderColor: roles.borderStrong,
      activeShadow: `0 0 0 3px ${roles.brandSoft}`,
    },
    Select: {
      controlHeight: 36,
      optionSelectedBg: roles.brandSoft,
      borderRadius: 10,
    },
    DatePicker: { controlHeight: 36 },
    Tabs: {
      inkBarColor: roles.brand,
      itemSelectedColor: roles.brand,
      itemHoverColor: roles.brandHover,
      titleFontSize: 14,
    },
    Menu: {
      itemSelectedBg: roles.brandSoft,
      itemSelectedColor: roles.brandSoftForeground,
      itemBorderRadius: 10,
      itemHeight: 40,
      itemHoverBg: roles.surfaceMuted,
      itemHoverColor: roles.text,
    },
    Tag: { defaultBg: roles.surfaceSubtle, borderRadiusSM: 999 },
    Modal: { borderRadiusLG: 16, titleFontSize: 17 },
    Drawer: {},
    Progress: { defaultColor: roles.brand, remainingColor: roles.surfaceMuted },
    Table: { headerBg: roles.surfaceSubtle, borderRadius: 12 },
    Tooltip: { borderRadius: 8, colorBgSpotlight: roles.ink },
    Segmented: {
      itemSelectedBg: roles.surface,
      trackBg: roles.surfaceMuted,
      borderRadius: 10,
    },
    Pagination: { itemActiveBg: roles.brandSoft },
    Empty: { colorTextDisabled: roles.textSubtle },
    Alert: { borderRadiusLG: 12 },
    Avatar: { borderRadius: 999 },
  };
}

function antdTheme(theme) {
  const roles = theme.roles;
  return {
    token: {
      colorPrimary: roles.brand,
      colorPrimaryHover: roles.brandHover,
      colorPrimaryActive: roles.brandStrong,
      colorText: roles.text,
      colorTextSecondary: roles.textMuted,
      colorTextTertiary: roles.textSubtle,
      colorTextQuaternary: roles.textSubtle,
      colorBgLayout: roles.canvas,
      colorBgContainer: roles.surface,
      colorBgElevated: roles.surfaceRaised,
      colorBorder: roles.border,
      colorBorderSecondary: roles.borderSubtle,
      colorSuccess: roles.success,
      colorWarning: roles.warning,
      colorError: roles.danger,
      colorInfo: roles.info,
      colorLink: roles.brand,
      colorLinkHover: roles.brandHover,
      borderRadius: 10,
      borderRadiusLG: 16,
      borderRadiusSM: 8,
      controlHeight: 36,
      controlHeightSM: 32,
      controlHeightLG: 44,
      fontFamily: "var(--font-sans), system-ui, sans-serif",
      fontSize: 14,
      boxShadow: shadows.card,
      boxShadowSecondary: shadows.raised,
    },
    components: antdComponents(roles),
  };
}

export function buildAntdThemesTs() {
  const records = {};
  for (const theme of themes) records[theme.id] = antdTheme(theme);
  return `${BANNER}import type { ThemeConfig } from "antd";
import type { ThemeId } from "./tokens";

export const ANTD_THEMES: Record<ThemeId, ThemeConfig> = ${JSON.stringify(
    records,
    null,
    2,
  )};
`;
}

function alpha(name) {
  return `color-mix(in srgb, var(${name}) calc(<alpha-value> * 100%), transparent)`;
}

export function buildTailwindTheme() {
  const colorMap = {
    border: alpha("--color-border"),
    "border-subtle": alpha("--color-border-subtle"),
    "border-strong": alpha("--color-border-strong"),
    input: alpha("--color-border-strong"),
    ring: alpha("--color-focus-ring"),
    background: alpha("--background"),
    canvas: alpha("--color-canvas"),
    foreground: alpha("--foreground"),
    primary: {
      DEFAULT: alpha("--primary"),
      foreground: alpha("--primary-foreground"),
    },
    secondary: {
      DEFAULT: alpha("--secondary"),
      foreground: alpha("--secondary-foreground"),
    },
    destructive: {
      DEFAULT: alpha("--destructive"),
      foreground: alpha("--destructive-foreground"),
    },
    muted: {
      DEFAULT: alpha("--muted"),
      foreground: alpha("--muted-foreground"),
    },
    accent: {
      DEFAULT: alpha("--accent"),
      foreground: alpha("--accent-foreground"),
    },
    popover: {
      DEFAULT: alpha("--popover"),
      foreground: alpha("--popover-foreground"),
    },
    card: {
      DEFAULT: alpha("--card"),
      foreground: alpha("--card-foreground"),
    },
    surface: {
      DEFAULT: alpha("--color-surface"),
      muted: alpha("--color-surface-muted"),
      subtle: alpha("--color-surface-subtle"),
      raised: alpha("--color-surface-raised"),
      inverse: alpha("--color-surface-inverse"),
    },
    brand: {
      DEFAULT: alpha("--color-brand"),
      hover: alpha("--color-brand-hover"),
      strong: alpha("--color-brand-strong"),
      foreground: alpha("--color-brand-foreground"),
      soft: alpha("--color-brand-soft"),
      "soft-foreground": alpha("--color-brand-soft-foreground"),
      "soft-border": alpha("--color-brand-soft-border"),
    },
    ink: {
      DEFAULT: alpha("--ink"),
      foreground: alpha("--ink-foreground"),
    },
    violet: {
      DEFAULT: alpha("--violet"),
      foreground: alpha("--violet-foreground"),
      surface: alpha("--violet-surface"),
    },
    rose: {
      DEFAULT: alpha("--rose"),
      surface: alpha("--rose-surface"),
    },
    teal: {
      DEFAULT: alpha("--teal"),
      surface: alpha("--teal-surface"),
    },
    success: {
      DEFAULT: alpha("--success"),
      foreground: alpha("--success-foreground"),
      surface: alpha("--success-surface"),
    },
    warning: {
      DEFAULT: alpha("--warning"),
      foreground: alpha("--warning-foreground"),
      surface: alpha("--warning-surface"),
    },
    info: {
      DEFAULT: alpha("--info"),
      foreground: alpha("--info-foreground"),
      surface: alpha("--info-surface"),
    },
    star: alpha("--star"),
  };

  const fontSizes = {};
  for (const [key, value] of Object.entries(typography.fontSize)) {
    fontSizes[key] = [value[0], { lineHeight: value[1], letterSpacing: value[2] }];
  }

  const theme = {
    colors: colorMap,
    borderRadius: {
      xs: "var(--radius-xs)",
      sm: "var(--radius-sm)",
      DEFAULT: "var(--radius-sm)",
      md: "var(--radius-md)",
      lg: "var(--radius-lg)",
      xl: "var(--radius-xl)",
      "2xl": "var(--radius-2xl)",
      card: "var(--radius-card)",
      control: "var(--radius-control)",
      full: "var(--radius-full)",
    },
    boxShadow: {
      card: "var(--shadow-card)",
      raised: "var(--shadow-raised)",
      popover: "var(--shadow-popover)",
      focus: "var(--shadow-focus)",
    },
    fontFamily: {
      sans: [
        "var(--font-sans)",
        "Inter",
        "PingFang SC",
        "Hiragino Sans GB",
        "Microsoft YaHei",
        "Noto Sans SC",
        "system-ui",
        "sans-serif",
      ],
      serif: [
        "var(--font-serif)",
        "Songti SC",
        "STSong",
        "Noto Serif SC",
        "Source Han Serif SC",
        "SimSun",
        "Georgia",
        "serif",
      ],
      mono: typography.fontFamily.mono.split(", "),
    },
    fontSize: fontSizes,
    backgroundImage: {
      "gradient-radial": "radial-gradient(var(--tw-gradient-stops))",
      "gradient-conic": "conic-gradient(from 180deg at 50% 50%, var(--tw-gradient-stops))",
      "gradient-hero": "var(--gradient-hero)",
      "gradient-brand": "var(--gradient-brand)",
    },
    zIndex: {
      sticky: "10",
      header: "20",
      drawer: "30",
      modal: "40",
      toast: "50",
    },
  };

  return `${BANNER}module.exports = ${JSON.stringify(theme, null, 2)};\n`;
}

export function buildTokensJson() {
  return JSON.stringify(
    {
      version: 1,
      generatedFrom: "shared/design/source",
      defaultTheme: DEFAULT_THEME_ID,
      themes: Object.fromEntries(themes.map(theme => [theme.id, themeRecord(theme)])),
      shared: SHARED,
      contrastPairs: CONTRAST_PAIRS,
      palette,
    },
    null,
    2,
  );
}
