/**
 * Pure generators for the design-system artifacts. No IO here; the CLI in
 * scripts/build-tokens.mjs writes the output. Every theme-dependent value comes
 * from theme-compile.mjs, so build output and runtime output share one compiler.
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
import { compileAntd, compileTheme, themeCss } from "./theme-compile.mjs";
import { FONT_FAMILIES, SEMANTIC_ROLES } from "./theme-format.mjs";
import {
  BUILTIN_THEME_JSON,
  CONTRAST_PAIRS,
  DEFAULT_THEME_ID,
  LEGACY_ALIASES,
  themes,
} from "./themes.mjs";

const BANNER = `/* eslint-disable */
/**
 * GENERATED FILE - do not edit by hand.
 * Source: shared/design/source/*.mjs and shared/design/themes/*.theme.json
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
  // Skip aliases that name a token defined above (`--gradient-hero`) -
  // re-declaring them would self-reference.
  for (const [alias, target] of Object.entries(LEGACY_ALIASES)) {
    if (alias === target) continue;
    lines.push(`  ${alias}: ${target.startsWith("--") ? `var(${target})` : target};`);
  }
  lines.push("}");
  return lines.join("\n");
}

export function buildCss() {
  const blocks = themes.map(theme =>
    themeCss(theme, { isDefault: theme.id === DEFAULT_THEME_ID }),
  );
  return [
    BANNER,
    "/* Theme-independent scale, layout and legacy alias contract. */",
    sharedCss(),
    "",
    "/* Theme blocks. Switch by setting data-theme on <html>; dark blocks also need data-mode. */",
    blocks.join("\n\n"),
    "",
  ].join("\n");
}

/** Legacy alias values for one theme: role aliases resolve to that theme's colours. */
function legacyValues(theme) {
  const values = {};
  for (const [alias, target] of Object.entries(LEGACY_ALIASES)) {
    if (!target.startsWith("--")) {
      values[alias] = target;
      continue;
    }
    const role = Object.entries(SEMANTIC_ROLES).find(([, cssVar]) => cssVar === target)?.[0];
    if (role) values[alias] = theme.roles[role];
  }
  return values;
}

function themeRecord(theme) {
  const light = compileTheme(theme, "light");
  return {
    id: theme.id,
    label: theme.label,
    description: theme.description,
    colorScheme: "light",
    roles: theme.roles,
    fonts: theme.fonts,
    shape: theme.shape,
    hasDark: theme.dark !== null,
    // The full dark set (shape + dark colours), the same as runtime getThemeDefinition, so a dark
    // preview frame gets every variable and never inherits the document's theme.
    dark: theme.dark ? { roles: theme.dark.roles, cssVars: compileTheme(theme, "dark").cssVars } : null,
    cssVars: { ...light.cssVars, ...legacyValues(theme) },
  };
}

export function buildTokensTs() {
  const records = {};
  for (const theme of themes) records[theme.id] = themeRecord(theme);
  return `${BANNER}/** Every selectable theme, in picker order. */
export const THEME_IDS = ${JSON.stringify(themes.map(theme => theme.id))} as const;
export type ThemeId = (typeof THEME_IDS)[number];

export const DEFAULT_THEME_ID = ${JSON.stringify(DEFAULT_THEME_ID)} as const;

/** Semantic role name -> CSS custom property. */
export const ROLE_VARS = ${JSON.stringify(SEMANTIC_ROLES, null, 2)} as const;

/** Allow-listed font family -> the next/font CSS variable that defines it. */
export const FONT_VARS = ${JSON.stringify(FONT_FAMILIES, null, 2)} as const;

export type ShadowLayer = {
  readonly x: number;
  readonly y: number;
  readonly blur: number;
  readonly spread: number;
  readonly role?: string;
  readonly color?: string;
  readonly opacity?: number;
};

export type ThemeShape = {
  readonly radius: { readonly chip: number; readonly control: number; readonly card: number; readonly panel: number };
  readonly border: {
    readonly control: { readonly width: number; readonly role: string; readonly filledRole?: string };
    readonly panel: { readonly width: number; readonly role: string };
  };
  readonly shadow: {
    readonly control: readonly ShadowLayer[];
    readonly controlHover: readonly ShadowLayer[];
    readonly controlActive: readonly ShadowLayer[];
    readonly card: readonly ShadowLayer[];
    readonly raised: readonly ShadowLayer[];
    readonly popover: readonly ShadowLayer[];
    readonly filled: readonly ShadowLayer[];
  };
  readonly controlLift: number;
  readonly pagePattern:
    | { readonly kind: "none" }
    | { readonly kind: "grid" | "dots"; readonly role: string; readonly opacity: number; readonly size: number };
};

export type ThemeDefinition = {
  id: string;
  label: string;
  description: string;
  colorScheme: "light" | "dark";
  roles: Record<string, string>;
  cssVars: Record<string, string>;
  fonts: { display: string; body: string; reading: string };
  shape: ThemeShape;
  hasDark: boolean;
  dark: { roles: Record<string, string>; cssVars: Record<string, string> } | null;
};

export const THEMES = ${JSON.stringify(records, null, 2)} as const satisfies Record<
  ThemeId,
  ThemeDefinition
>;

/** Raw built-in theme JSON per id (the runtime reads these). */
export const BUILTIN_THEME_SOURCES = ${JSON.stringify(BUILTIN_THEME_JSON, null, 2)} as const;

/** Default theme roles, keyed by semantic name. */
export const ROLES = THEMES[DEFAULT_THEME_ID].roles;

/** Default theme values, keyed by CSS custom property (roles, shape and legacy aliases). */
export const MYTUTOR_TOKENS = THEMES.mytutor.cssVars;
export type MytutorTokenName = keyof typeof MYTUTOR_TOKENS;

/** Theme-independent scale and layout contract. */
export const SHARED_TOKENS = ${JSON.stringify(SHARED, null, 2)} as const;

/** Layout landmarks asserted by the fidelity tests. */
export const LAYOUT = ${JSON.stringify(layout, null, 2)} as const;
`;
}

export function buildAntdThemesTs() {
  const records = {};
  for (const theme of themes) {
    records[theme.id] = {
      light: compileAntd(theme, "light"),
      dark: theme.dark ? compileAntd(theme, "dark") : null,
    };
  }
  return `${BANNER}import type { ThemeConfig } from "antd";
import type { ThemeId } from "./tokens";

/** antd ThemeConfig per built-in and mode. dark is null for a light-only theme. */
export const ANTD_THEMES: Record<ThemeId, { light: ThemeConfig; dark: ThemeConfig | null }> = ${JSON.stringify(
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
    overlay: alpha("--color-overlay"),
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
      surface: alpha("--destructive-surface"),
      "soft-foreground": alpha("--destructive-soft-foreground"),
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
    "brand-text": alpha("--color-brand-text"),
    "hero-foreground": alpha("--color-hero-foreground"),
    "hero-muted-foreground": alpha("--color-hero-muted-foreground"),
    "hero-accent": alpha("--color-hero-accent"),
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
    // Edge of a solid brand fill: the theme's filled-edge role, transparent where it has none.
    "control-filled": "var(--color-border-control-filled, transparent)",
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
      chip: "var(--radius-chip)",
      control: "var(--radius-control)",
      card: "var(--radius-card)",
      panel: "var(--radius-panel)",
      full: "var(--radius-full)",
    },
    boxShadow: {
      control: "var(--shadow-control)",
      "control-hover": "var(--shadow-control-hover)",
      "control-active": "var(--shadow-control-active)",
      card: "var(--shadow-card)",
      raised: "var(--shadow-raised)",
      popover: "var(--shadow-popover)",
      filled: "var(--shadow-filled)",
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
      display: ["var(--font-display)"],
      body: ["var(--font-body)"],
      reading: ["var(--font-reading)"],
    },
    fontSize: fontSizes,
    backgroundImage: {
      "gradient-radial": "radial-gradient(var(--tw-gradient-stops))",
      "gradient-conic": "conic-gradient(from 180deg at 50% 50%, var(--tw-gradient-stops))",
      "gradient-hero": "var(--gradient-hero)",
      "gradient-brand": "var(--gradient-brand)",
      "page-pattern": "var(--page-pattern)",
    },
    backgroundSize: {
      // Both axes: a single value would size the second layer `100px auto`, which
      // draws the vertical lines only (task 12e, S-1). The grid needs a square tile.
      pattern: "var(--page-pattern-size) var(--page-pattern-size)",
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
      generatedFrom: "shared/design/source and shared/design/themes",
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
