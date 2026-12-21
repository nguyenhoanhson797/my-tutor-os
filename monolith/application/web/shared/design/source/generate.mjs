/**
 * Pure generators for the design-system artifacts. No IO here; the CLI in
 * scripts/build-tokens.mjs writes the output. Every theme-dependent value comes
 * from theme-compile.mjs, so build output and runtime output share one compiler.
 */

import {
  breakpoints,
  dimensions,
  layout,
  micro,
  motion,
  palette,
  radii,
  shadows,
  sizes,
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
  dimensions,
  micro,
  sizes,
  breakpoints,
  zIndex,
};

function cssValue(value) {
  return String(value).replace(/\s+/g, " ").trim();
}

function kebab(key) {
  return key.replace(/[A-Z]/g, letter => `-${letter.toLowerCase()}`);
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
    lines.push(`  --layout-${kebab(key)}: ${value};`);
  }
  for (const [key, value] of Object.entries(dimensions)) {
    lines.push(`  --dimension-${kebab(key)}: ${value};`);
  }
  for (const [key, value] of Object.entries(micro)) {
    lines.push(`  --micro-${kebab(key)}: ${value};`);
  }
  for (const [group, entries] of Object.entries(sizes)) {
    for (const [key, value] of Object.entries(entries)) {
      lines.push(`  --size-${group}-${kebab(key)}: ${value};`);
    }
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
    scale: theme.scale,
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

export type ThemeScale = {
  readonly spaceUnit: number;
  readonly control: {
    readonly height: number;
    readonly heightSm: number;
    readonly heightLg: number;
    readonly paddingX: number;
    readonly iconSize: number;
  };
  readonly pad: { readonly card: number; readonly cardLg: number; readonly panel: number; readonly page: number };
  readonly gap: { readonly stack: number; readonly section: number };
  readonly type: { readonly headingWeight: number; readonly strongWeight: number; readonly labelWeight: number };
};

export type ThemeShape = {
  readonly radius: {
    readonly chip: number;
    readonly control: number;
    readonly card: number;
    readonly panel: number;
    readonly nav: number;
  };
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
    readonly field: readonly ShadowLayer[];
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
  scale: ThemeScale;
  shape: ThemeShape;
  hasDark: boolean;
  dark: { roles: Record<string, string>; cssVars: Record<string, string> } | null;
};

export const THEMES = ${JSON.stringify(records, null, 2)} as const satisfies Record<
  ThemeId,
  ThemeDefinition
>;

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

/**
 * Raw built-in theme JSON per id. Split out of tokens.ts so the shell theme
 * runtime (which only needs the compiled THEMES) never downloads the sources;
 * runtime.ts reads them to validate runtime themes and to list the built-ins.
 */
export function buildThemeSourcesTs() {
  return `${BANNER}export const BUILTIN_THEME_SOURCES = ${JSON.stringify(BUILTIN_THEME_JSON, null, 2)} as const;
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

/** Tailwind's own spacing steps (the ones with a rem value); `0` and `px` keep their defaults. */
const SPACE_STEPS = [
  "0.5", "1", "1.5", "2", "2.5", "3", "3.5", "4", "5", "6", "7", "8", "9", "10", "11", "12", "14", "16",
  "20", "24", "28", "32", "36", "40", "44", "48", "52", "56", "60", "64", "72", "80", "96",
];

/** Typography role -> [scale step, theme weight]. `regular` is the shared 400 weight. */
const TYPE_ROLES = {
  display: ["5xl", "heading"],
  "heading-1": ["4xl", "heading"],
  "heading-2": ["3xl", "heading"],
  "heading-3": ["2xl", "heading"],
  "heading-4": ["lg", "strong"],
  body: ["base", "regular"],
  "body-sm": ["sm", "regular"],
  label: ["sm", "label"],
  "label-sm": ["xs", "strong"],
  caption: ["caption", "regular"],
};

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
  for (const key of Object.keys(typography.fontSize)) {
    fontSizes[key] = [
      `var(--text-${key})`,
      { lineHeight: `var(--text-${key}-line)`, letterSpacing: `var(--text-${key}-tracking)` },
    ];
    // Size only (`text-size-sm`): for text whose line height comes from its own leading-* or its
    // parent, so a step can replace an arbitrary pixel size without moving the layout.
    fontSizes[`size-${key}`] = `var(--text-${key})`;
  }
  // Typography roles: one utility sets size, line height, tracking and weight. The size comes
  // from the shared scale, the weight from the theme (--weight-heading, --weight-strong,
  // --weight-label), so a theme that sets heavier headings reaches every heading.
  for (const [role, [step, weight]] of Object.entries(TYPE_ROLES)) {
    fontSizes[role] = [
      `var(--text-${step})`,
      { lineHeight: `var(--text-${step}-line)`, letterSpacing: `var(--text-${step}-tracking)`, fontWeight: `var(--weight-${weight})` },
    ];
  }

  // Padding, margin, gap and space-* steps scale with the theme's --space-unit (0.25rem on the
  // stock scale, so every step keeps its Tailwind value). Widths and heights are not scaled.
  const unitScale = {};
  for (const step of SPACE_STEPS) unitScale[step] = `calc(var(--space-unit) * ${step})`;
  const gapNames = { stack: "var(--gap-stack)", section: "var(--gap-section)" };
  const padNames = {
    card: "var(--pad-card)",
    "card-lg": "var(--pad-card-lg)",
    panel: "var(--pad-panel)",
    page: "var(--pad-page)",
    control: "var(--control-padding-x)",
  };
  const controlSizes = {
    control: "var(--control-height)",
    "control-sm": "var(--control-height-sm)",
    "control-lg": "var(--control-height-lg)",
    icon: "var(--control-icon-size)",
  };

  // Theme-independent fixed dimensions. Every key is a named utility:
  // w-modal-md, max-w-content-feature, size-avatar-lg, h-switch-track-height.
  const layoutSizes = {};
  for (const key of Object.keys(layout)) {
    if (key === "coverRatio") continue;
    layoutSizes[kebab(key)] = `var(--layout-${kebab(key)})`;
  }
  const dimensionSizes = {};
  for (const key of Object.keys(dimensions)) {
    dimensionSizes[kebab(key)] = `var(--dimension-${kebab(key)})`;
  }
  const squareSizes = {};
  for (const [group, entries] of Object.entries(sizes)) {
    for (const key of Object.keys(entries)) {
      const name = `${group}-${kebab(key)}`;
      squareSizes[name] = `var(--size-${name})`;
    }
  }
  const fixedSizes = { ...layoutSizes, ...dimensionSizes, ...squareSizes };

  const spacingNames = {
    "icon-indent": "var(--micro-icon-indent)",
    "icon-indent-tight": "var(--micro-icon-indent-tight)",
  };
  const switchOffsets = {
    "switch-on": "var(--size-switch-on)",
    "switch-off": "var(--size-switch-off)",
    "switch-sm-on": "var(--size-switch-sm-on)",
    "switch-sm-off": "var(--size-switch-sm-off)",
  };

  const theme = {
    colors: colorMap,
    padding: { ...unitScale, ...padNames, ...spacingNames },
    margin: { ...unitScale, ...gapNames, ...spacingNames },
    gap: { ...unitScale, ...gapNames, ...padNames, ...spacingNames, heatmap: "var(--size-heatmap-gap)" },
    space: { ...unitScale, ...gapNames, ...spacingNames },
    inset: { handle: "var(--micro-handle-offset)", ...switchOffsets },
    translate: switchOffsets,
    height: { ...fixedSizes, ...controlSizes },
    minHeight: { ...fixedSizes, ...controlSizes },
    maxHeight: fixedSizes,
    width: { ...fixedSizes, ...controlSizes },
    minWidth: { ...fixedSizes, ...controlSizes },
    maxWidth: fixedSizes,
    size: fixedSizes,
    borderRadius: {
      micro: "var(--radius-micro)",
      xs: "var(--radius-xs)",
      sm: "var(--radius-sm)",
      DEFAULT: "var(--radius-sm)",
      md: "var(--radius-md)",
      lg: "var(--radius-lg)",
      xl: "var(--radius-xl)",
      "2xl": "var(--radius-2xl)",
      chip: "var(--radius-chip)",
      nav: "var(--radius-nav)",
      control: "var(--radius-control)",
      card: "var(--radius-card)",
      panel: "var(--radius-panel)",
      full: "var(--radius-full)",
    },
    borderWidth: {
      decor: "var(--micro-decorative-ring-width)",
    },
    lineHeight: {
      control: "var(--micro-leading-control)",
      micro: "var(--micro-leading-micro)",
    },
    blur: {
      subtle: "var(--micro-blur-subtle)",
      soft: "var(--micro-blur-soft)",
    },
    gridTemplateColumns: {
      "with-rail": "minmax(0, 1fr) var(--layout-rail-width)",
      "with-market-rail": "minmax(0, 1fr) var(--layout-market-rail-width)",
      "with-field-wide": "minmax(0, 1fr) var(--dimension-field-wide)",
      "settings-split": "minmax(0, var(--dimension-settings-list)) minmax(0, 1fr)",
      market: "var(--layout-market-filters-width) minmax(0, 1fr)",
      "market-wide": "var(--layout-market-filters-width) minmax(0, 1fr) var(--layout-market-rail-width)",
      "provider-cards": "repeat(auto-fill, minmax(min(100%, var(--dimension-provider-card)), 1fr))",
      "course-cards": "repeat(auto-fill, minmax(min(100%, var(--dimension-course-card)), 1fr))",
    },
    boxShadow: {
      control: "var(--shadow-control)",
      "control-hover": "var(--shadow-control-hover)",
      "control-active": "var(--shadow-control-active)",
      card: "var(--shadow-card)",
      raised: "var(--shadow-raised)",
      popover: "var(--shadow-popover)",
      filled: "var(--shadow-filled)",
      field: "var(--shadow-field)",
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
    // Weights come from the theme, so a theme that sets heavier headings reaches every heading.
    fontWeight: {
      heading: "var(--weight-heading)",
      strong: "var(--weight-strong)",
      label: "var(--weight-label)",
    },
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
    screens: breakpoints,
    zIndex: { ...zIndex },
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
