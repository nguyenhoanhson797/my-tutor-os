/* eslint-disable */
/**
 * GENERATED FILE - do not edit by hand.
 * Source: shared/design/source/*.mjs and shared/design/themes/*.theme.json
 * Regenerate: npm run tokens:build
 */
/** Every selectable theme, in picker order. */
export const THEME_IDS = ["pop","mytutor","friendly","mytutor-contrast"] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export const DEFAULT_THEME_ID = "pop" as const;

/** Semantic role name -> CSS custom property. */
export const ROLE_VARS = {
  "canvas": "--color-canvas",
  "surface": "--color-surface",
  "surfaceMuted": "--color-surface-muted",
  "surfaceSubtle": "--color-surface-subtle",
  "surfaceRaised": "--color-surface-raised",
  "surfaceInverse": "--color-surface-inverse",
  "text": "--color-text",
  "textMuted": "--color-text-muted",
  "textMutedForeground": "--color-text-muted-foreground",
  "textSubtle": "--color-text-subtle",
  "textInverse": "--color-text-inverse",
  "border": "--color-border",
  "borderSubtle": "--color-border-subtle",
  "borderStrong": "--color-border-strong",
  "brand": "--color-brand",
  "brandText": "--color-brand-text",
  "brandHover": "--color-brand-hover",
  "brandStrong": "--color-brand-strong",
  "brandForeground": "--color-brand-foreground",
  "brandSoft": "--color-brand-soft",
  "brandSoftForeground": "--color-brand-soft-foreground",
  "brandSoftBorder": "--color-brand-soft-border",
  "ink": "--color-ink",
  "inkForeground": "--color-ink-foreground",
  "teal": "--color-teal",
  "tealForeground": "--color-teal-foreground",
  "tealSoft": "--color-teal-soft",
  "tealSoftForeground": "--color-teal-soft-foreground",
  "violet": "--color-violet",
  "violetForeground": "--color-violet-foreground",
  "violetSoft": "--color-violet-soft",
  "violetSoftForeground": "--color-violet-soft-foreground",
  "rose": "--color-rose",
  "roseForeground": "--color-rose-foreground",
  "roseSoft": "--color-rose-soft",
  "roseSoftForeground": "--color-rose-soft-foreground",
  "success": "--color-success",
  "successForeground": "--color-success-foreground",
  "successSoft": "--color-success-soft",
  "successSoftForeground": "--color-success-soft-foreground",
  "warning": "--color-warning",
  "warningSoft": "--color-warning-soft",
  "warningSoftForeground": "--color-warning-soft-foreground",
  "danger": "--color-danger",
  "dangerForeground": "--color-danger-foreground",
  "dangerSoft": "--color-danger-soft",
  "dangerSoftForeground": "--color-danger-soft-foreground",
  "info": "--color-info",
  "infoSoft": "--color-info-soft",
  "infoSoftForeground": "--color-info-soft-foreground",
  "star": "--color-star",
  "starForeground": "--color-star-foreground",
  "overlay": "--color-overlay",
  "focusRing": "--color-focus-ring",
  "artScreen": "--color-art-screen",
  "heroForeground": "--color-hero-foreground",
  "heroMutedForeground": "--color-hero-muted-foreground",
  "heroAccent": "--color-hero-accent"
} as const;

/** Allow-listed font family -> the next/font CSS variable that defines it. */
export const FONT_VARS = {
  "Inter": "--font-inter",
  "Lora": "--font-lora",
  "Bricolage Grotesque": "--font-bricolage",
  "Nunito Sans": "--font-nunito-sans",
  "Lexend": "--font-lexend",
  "Nunito": "--font-nunito"
} as const;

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

export const THEMES = {
  "pop": {
    "id": "pop",
    "label": "Pop",
    "description": "Bold outlines, hard shadows and bright colours.",
    "colorScheme": "light",
    "roles": {
      "canvas": "#fdfdfd",
      "surface": "#ffffff",
      "surfaceMuted": "#eeeffa",
      "surfaceSubtle": "#fbf8ca",
      "surfaceRaised": "#ffffff",
      "surfaceInverse": "#060606",
      "text": "#060606",
      "textMuted": "#4d4d4d",
      "textMutedForeground": "#ffffff",
      "textSubtle": "#636363",
      "textInverse": "#ffffff",
      "border": "#cecece",
      "borderSubtle": "#dedede",
      "borderStrong": "#868686",
      "brand": "#feb4f7",
      "brandText": "#a3195b",
      "brandHover": "#e9a1e3",
      "brandStrong": "#d98cd2",
      "brandForeground": "#060606",
      "brandSoft": "#ffe5fc",
      "brandSoftForeground": "#a3195b",
      "brandSoftBorder": "#f0bfea",
      "ink": "#060606",
      "inkForeground": "#ffffff",
      "teal": "#008760",
      "tealForeground": "#ffffff",
      "tealSoft": "#9cf4ce",
      "tealSoftForeground": "#003f28",
      "violet": "#8248cc",
      "violetForeground": "#ffffff",
      "violetSoft": "#ece2ff",
      "violetSoftForeground": "#472077",
      "rose": "#dd3858",
      "roseForeground": "#ffffff",
      "roseSoft": "#ffe7e8",
      "roseSoftForeground": "#89002a",
      "success": "#037e48",
      "successForeground": "#ffffff",
      "successSoft": "#d5f9e0",
      "successSoftForeground": "#004c24",
      "warning": "#9a6600",
      "warningSoft": "#fff6c8",
      "warningSoftForeground": "#6d3800",
      "danger": "#ce262f",
      "dangerForeground": "#ffffff",
      "dangerSoft": "#ffe7e4",
      "dangerSoftForeground": "#900007",
      "info": "#206db0",
      "infoSoft": "#ddedff",
      "infoSoftForeground": "#004288",
      "star": "#c96a00",
      "starForeground": "#ffffff",
      "overlay": "rgba(18, 18, 18, 0.5)",
      "focusRing": "#060606",
      "artScreen": "#151e2e",
      "heroForeground": "#060606",
      "heroMutedForeground": "#1f1f1f",
      "heroAccent": "#4a044e"
    },
    "fonts": {
      "display": "Lexend",
      "body": "Nunito",
      "reading": "Nunito"
    },
    "scale": {
      "spaceUnit": 4,
      "control": {
        "height": 40,
        "heightSm": 36,
        "heightLg": 48,
        "paddingX": 16,
        "iconSize": 16
      },
      "pad": {
        "card": 20,
        "cardLg": 32,
        "panel": 24,
        "page": 20
      },
      "gap": {
        "stack": 16,
        "section": 20
      },
      "type": {
        "headingWeight": 700,
        "strongWeight": 600,
        "labelWeight": 500
      }
    },
    "shape": {
      "radius": {
        "chip": 4,
        "control": 8,
        "card": 12,
        "panel": 12,
        "nav": 32
      },
      "border": {
        "control": {
          "width": 2,
          "role": "ink",
          "filledRole": "ink"
        },
        "panel": {
          "width": 1,
          "role": "borderSubtle"
        }
      },
      "shadow": {
        "control": [
          {
            "x": 3,
            "y": 3,
            "blur": 0,
            "spread": 0,
            "role": "ink"
          }
        ],
        "controlHover": [
          {
            "x": 4,
            "y": 4,
            "blur": 0,
            "spread": 0,
            "role": "ink"
          }
        ],
        "controlActive": [
          {
            "x": 1,
            "y": 1,
            "blur": 0,
            "spread": 0,
            "role": "ink"
          }
        ],
        "card": [],
        "raised": [
          {
            "x": 4,
            "y": 4,
            "blur": 0,
            "spread": 0,
            "role": "ink"
          }
        ],
        "popover": [
          {
            "x": 0,
            "y": 8,
            "blur": 24,
            "spread": 0,
            "opacity": 0.14,
            "role": "ink"
          }
        ],
        "filled": [
          {
            "x": 3,
            "y": 3,
            "blur": 0,
            "spread": 0,
            "role": "ink"
          }
        ],
        "field": []
      },
      "controlLift": 1,
      "pagePattern": {
        "kind": "grid",
        "role": "tealSoft",
        "opacity": 0.21,
        "size": 100
      }
    },
    "hasDark": true,
    "dark": {
      "roles": {
        "canvas": "#16141a",
        "surface": "#201d26",
        "surfaceMuted": "#2a2632",
        "surfaceSubtle": "#252213",
        "surfaceRaised": "#2a2632",
        "surfaceInverse": "#f2f2f2",
        "text": "#f5f3f7",
        "textMuted": "#c9c4d0",
        "textMutedForeground": "#16141a",
        "textSubtle": "#a7a1b2",
        "textInverse": "#16141a",
        "border": "#3a3542",
        "borderSubtle": "#2e2a36",
        "borderStrong": "#5b5566",
        "brand": "#f5b3dc",
        "brandText": "#f7c6e4",
        "brandHover": "#eaa6d2",
        "brandStrong": "#d88bbd",
        "brandForeground": "#16141a",
        "brandSoft": "#3a1f2f",
        "brandSoftForeground": "#f7c6e4",
        "brandSoftBorder": "#6b2f4e",
        "ink": "#f2f2f2",
        "inkForeground": "#16141a",
        "teal": "#8fe8c4",
        "tealForeground": "#16141a",
        "tealSoft": "#163b30",
        "tealSoftForeground": "#b6f5dd",
        "violet": "#cdb8ff",
        "violetForeground": "#16141a",
        "violetSoft": "#2e2648",
        "violetSoftForeground": "#e4dbff",
        "rose": "#f7a8c4",
        "roseForeground": "#16141a",
        "roseSoft": "#4a1f30",
        "roseSoftForeground": "#ffd6e6",
        "success": "#6ee7b0",
        "successForeground": "#16141a",
        "successSoft": "#15382a",
        "successSoftForeground": "#c9f7dd",
        "warning": "#fde68a",
        "warningSoft": "#46361a",
        "warningSoftForeground": "#fef3c7",
        "danger": "#fca5a5",
        "dangerForeground": "#16141a",
        "dangerSoft": "#4a1f24",
        "dangerSoftForeground": "#ffd5d5",
        "info": "#93c5fd",
        "infoSoft": "#1d2f4d",
        "infoSoftForeground": "#dbeafe",
        "star": "#fde047",
        "starForeground": "#16141a",
        "overlay": "rgba(0, 0, 0, 0.7)",
        "focusRing": "#f2f2f2",
        "artScreen": "#0b1220",
        "heroForeground": "#f5f3f7",
        "heroMutedForeground": "#c9c4d0",
        "heroAccent": "#f7c6e4"
      },
      "cssVars": {
        "--font-display": "var(--font-lexend), system-ui, sans-serif",
        "--font-body": "var(--font-nunito), system-ui, sans-serif",
        "--font-reading": "var(--font-nunito), system-ui, sans-serif",
        "--font-sans": "var(--font-body)",
        "--font-serif": "var(--font-reading)",
        "--radius-chip": "4px",
        "--radius-control": "8px",
        "--radius-card": "12px",
        "--radius-panel": "12px",
        "--radius-nav": "32px",
        "--space-unit": "0.25rem",
        "--control-height": "40px",
        "--control-height-sm": "36px",
        "--control-height-lg": "48px",
        "--control-padding-x": "16px",
        "--control-icon-size": "16px",
        "--pad-card": "1.25rem",
        "--pad-card-lg": "2rem",
        "--pad-panel": "1.5rem",
        "--pad-page": "1.25rem",
        "--gap-stack": "1rem",
        "--gap-section": "1.25rem",
        "--weight-heading": "700",
        "--weight-strong": "600",
        "--weight-label": "500",
        "--border-width-control": "2px",
        "--color-border-control": "var(--color-ink)",
        "--border-width-panel": "1px",
        "--color-border-panel": "var(--color-border-subtle)",
        "--color-border-control-filled": "var(--color-ink)",
        "--shadow-control": "3px 3px 0 var(--color-ink)",
        "--shadow-control-hover": "4px 4px 0 var(--color-ink)",
        "--shadow-control-active": "1px 1px 0 var(--color-ink)",
        "--shadow-card": "0 0 #0000",
        "--shadow-raised": "4px 4px 0 var(--color-ink)",
        "--shadow-popover": "0 8px 24px color-mix(in srgb, var(--color-ink) 14%, transparent)",
        "--shadow-filled": "3px 3px 0 var(--color-ink)",
        "--shadow-field": "0 0 #0000",
        "--control-lift": "1px",
        "--page-pattern": "linear-gradient(color-mix(in srgb, var(--color-teal-soft) 21%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in srgb, var(--color-teal-soft) 21%, transparent) 1px, transparent 1px)",
        "--page-pattern-size": "100px",
        "--color-canvas": "#16141a",
        "--color-surface": "#201d26",
        "--color-surface-muted": "#2a2632",
        "--color-surface-subtle": "#252213",
        "--color-surface-raised": "#2a2632",
        "--color-surface-inverse": "#f2f2f2",
        "--color-text": "#f5f3f7",
        "--color-text-muted": "#c9c4d0",
        "--color-text-muted-foreground": "#16141a",
        "--color-text-subtle": "#a7a1b2",
        "--color-text-inverse": "#16141a",
        "--color-border": "#3a3542",
        "--color-border-subtle": "#2e2a36",
        "--color-border-strong": "#5b5566",
        "--color-brand": "#f5b3dc",
        "--color-brand-text": "#f7c6e4",
        "--color-brand-hover": "#eaa6d2",
        "--color-brand-strong": "#d88bbd",
        "--color-brand-foreground": "#16141a",
        "--color-brand-soft": "#3a1f2f",
        "--color-brand-soft-foreground": "#f7c6e4",
        "--color-brand-soft-border": "#6b2f4e",
        "--color-ink": "#f2f2f2",
        "--color-ink-foreground": "#16141a",
        "--color-teal": "#8fe8c4",
        "--color-teal-foreground": "#16141a",
        "--color-teal-soft": "#163b30",
        "--color-teal-soft-foreground": "#b6f5dd",
        "--color-violet": "#cdb8ff",
        "--color-violet-foreground": "#16141a",
        "--color-violet-soft": "#2e2648",
        "--color-violet-soft-foreground": "#e4dbff",
        "--color-rose": "#f7a8c4",
        "--color-rose-foreground": "#16141a",
        "--color-rose-soft": "#4a1f30",
        "--color-rose-soft-foreground": "#ffd6e6",
        "--color-success": "#6ee7b0",
        "--color-success-foreground": "#16141a",
        "--color-success-soft": "#15382a",
        "--color-success-soft-foreground": "#c9f7dd",
        "--color-warning": "#fde68a",
        "--color-warning-soft": "#46361a",
        "--color-warning-soft-foreground": "#fef3c7",
        "--color-danger": "#fca5a5",
        "--color-danger-foreground": "#16141a",
        "--color-danger-soft": "#4a1f24",
        "--color-danger-soft-foreground": "#ffd5d5",
        "--color-info": "#93c5fd",
        "--color-info-soft": "#1d2f4d",
        "--color-info-soft-foreground": "#dbeafe",
        "--color-star": "#fde047",
        "--color-star-foreground": "#16141a",
        "--color-overlay": "rgba(0, 0, 0, 0.7)",
        "--color-focus-ring": "#f2f2f2",
        "--color-art-screen": "#0b1220",
        "--color-hero-foreground": "#f5f3f7",
        "--color-hero-muted-foreground": "#c9c4d0",
        "--color-hero-accent": "#f7c6e4",
        "--gradient-hero": "linear-gradient(135deg, #2a1f3d 0%, #3d1f33 100%)",
        "--gradient-brand": "linear-gradient(120deg, #f5b3dc 0%, #d88bbd 100%)",
        "--color-brand-hover-text": "var(--color-brand-hover)",
        "--shadow-focus-select": "var(--shadow-focus)"
      }
    },
    "cssVars": {
      "--font-display": "var(--font-lexend), system-ui, sans-serif",
      "--font-body": "var(--font-nunito), system-ui, sans-serif",
      "--font-reading": "var(--font-nunito), system-ui, sans-serif",
      "--font-sans": "var(--font-body)",
      "--font-serif": "var(--font-reading)",
      "--radius-chip": "4px",
      "--radius-control": "8px",
      "--radius-card": "12px",
      "--radius-panel": "12px",
      "--radius-nav": "32px",
      "--space-unit": "0.25rem",
      "--control-height": "40px",
      "--control-height-sm": "36px",
      "--control-height-lg": "48px",
      "--control-padding-x": "16px",
      "--control-icon-size": "16px",
      "--pad-card": "1.25rem",
      "--pad-card-lg": "2rem",
      "--pad-panel": "1.5rem",
      "--pad-page": "1.25rem",
      "--gap-stack": "1rem",
      "--gap-section": "1.25rem",
      "--weight-heading": "700",
      "--weight-strong": "600",
      "--weight-label": "500",
      "--border-width-control": "2px",
      "--color-border-control": "var(--color-ink)",
      "--border-width-panel": "1px",
      "--color-border-panel": "var(--color-border-subtle)",
      "--color-border-control-filled": "var(--color-ink)",
      "--shadow-control": "3px 3px 0 var(--color-ink)",
      "--shadow-control-hover": "4px 4px 0 var(--color-ink)",
      "--shadow-control-active": "1px 1px 0 var(--color-ink)",
      "--shadow-card": "0 0 #0000",
      "--shadow-raised": "4px 4px 0 var(--color-ink)",
      "--shadow-popover": "0 8px 24px color-mix(in srgb, var(--color-ink) 14%, transparent)",
      "--shadow-filled": "3px 3px 0 var(--color-ink)",
      "--shadow-field": "0 0 #0000",
      "--control-lift": "1px",
      "--page-pattern": "linear-gradient(color-mix(in srgb, var(--color-teal-soft) 21%, transparent) 1px, transparent 1px), linear-gradient(90deg, color-mix(in srgb, var(--color-teal-soft) 21%, transparent) 1px, transparent 1px)",
      "--page-pattern-size": "100px",
      "--color-canvas": "#fdfdfd",
      "--color-surface": "#ffffff",
      "--color-surface-muted": "#eeeffa",
      "--color-surface-subtle": "#fbf8ca",
      "--color-surface-raised": "#ffffff",
      "--color-surface-inverse": "#060606",
      "--color-text": "#060606",
      "--color-text-muted": "#4d4d4d",
      "--color-text-muted-foreground": "#ffffff",
      "--color-text-subtle": "#636363",
      "--color-text-inverse": "#ffffff",
      "--color-border": "#cecece",
      "--color-border-subtle": "#dedede",
      "--color-border-strong": "#868686",
      "--color-brand": "#feb4f7",
      "--color-brand-text": "#a3195b",
      "--color-brand-hover": "#e9a1e3",
      "--color-brand-strong": "#d98cd2",
      "--color-brand-foreground": "#060606",
      "--color-brand-soft": "#ffe5fc",
      "--color-brand-soft-foreground": "#a3195b",
      "--color-brand-soft-border": "#f0bfea",
      "--color-ink": "#060606",
      "--color-ink-foreground": "#ffffff",
      "--color-teal": "#008760",
      "--color-teal-foreground": "#ffffff",
      "--color-teal-soft": "#9cf4ce",
      "--color-teal-soft-foreground": "#003f28",
      "--color-violet": "#8248cc",
      "--color-violet-foreground": "#ffffff",
      "--color-violet-soft": "#ece2ff",
      "--color-violet-soft-foreground": "#472077",
      "--color-rose": "#dd3858",
      "--color-rose-foreground": "#ffffff",
      "--color-rose-soft": "#ffe7e8",
      "--color-rose-soft-foreground": "#89002a",
      "--color-success": "#037e48",
      "--color-success-foreground": "#ffffff",
      "--color-success-soft": "#d5f9e0",
      "--color-success-soft-foreground": "#004c24",
      "--color-warning": "#9a6600",
      "--color-warning-soft": "#fff6c8",
      "--color-warning-soft-foreground": "#6d3800",
      "--color-danger": "#ce262f",
      "--color-danger-foreground": "#ffffff",
      "--color-danger-soft": "#ffe7e4",
      "--color-danger-soft-foreground": "#900007",
      "--color-info": "#206db0",
      "--color-info-soft": "#ddedff",
      "--color-info-soft-foreground": "#004288",
      "--color-star": "#c96a00",
      "--color-star-foreground": "#ffffff",
      "--color-overlay": "rgba(18, 18, 18, 0.5)",
      "--color-focus-ring": "#060606",
      "--color-art-screen": "#151e2e",
      "--color-hero-foreground": "#060606",
      "--color-hero-muted-foreground": "#1f1f1f",
      "--color-hero-accent": "#4a044e",
      "--gradient-hero": "linear-gradient(135deg, #9c96f8 0%, #feb4f7 100%)",
      "--gradient-brand": "linear-gradient(120deg, #feb4f7 0%, #d98cd2 100%)",
      "--color-brand-hover-text": "var(--color-brand-text)",
      "--shadow-focus-select": "var(--shadow-focus)",
      "--background": "#fdfdfd",
      "--foreground": "#060606",
      "--card": "#ffffff",
      "--card-foreground": "#060606",
      "--popover": "#ffffff",
      "--popover-foreground": "#060606",
      "--primary": "#feb4f7",
      "--primary-foreground": "#060606",
      "--ink": "#060606",
      "--ink-foreground": "#ffffff",
      "--secondary": "#fbf8ca",
      "--secondary-foreground": "#060606",
      "--muted": "#eeeffa",
      "--muted-foreground": "#4d4d4d",
      "--accent": "#ffe5fc",
      "--accent-foreground": "#a3195b",
      "--destructive": "#ce262f",
      "--destructive-foreground": "#ffffff",
      "--destructive-surface": "#ffe7e4",
      "--destructive-soft-foreground": "#900007",
      "--border": "#cecece",
      "--input": "#868686",
      "--ring": "#060606",
      "--overlay": "rgba(18, 18, 18, 0.5)",
      "--violet": "#8248cc",
      "--violet-foreground": "#472077",
      "--violet-surface": "#ece2ff",
      "--rose": "#dd3858",
      "--rose-surface": "#ffe7e8",
      "--teal": "#008760",
      "--teal-surface": "#9cf4ce",
      "--accent-teal": "#008760",
      "--accent-navy": "#060606",
      "--surface-tint": "#fbf8ca",
      "--surface-raised": "#ffffff",
      "--success": "#037e48",
      "--success-foreground": "#004c24",
      "--success-surface": "#d5f9e0",
      "--warning": "#9a6600",
      "--warning-foreground": "#6d3800",
      "--warning-surface": "#fff6c8",
      "--star": "#c96a00",
      "--flashcard": "#8248cc",
      "--info": "#206db0",
      "--info-foreground": "#004288",
      "--info-surface": "#ddedff"
    }
  },
  "mytutor": {
    "id": "mytutor",
    "label": "MyTutorOS",
    "description": "Clean light surfaces, violet brand and teal learning accents.",
    "colorScheme": "light",
    "roles": {
      "canvas": "#faf9ff",
      "surface": "#ffffff",
      "surfaceMuted": "#f1f5f9",
      "surfaceSubtle": "#f8fafc",
      "surfaceRaised": "#ffffff",
      "surfaceInverse": "#0f172a",
      "text": "#0f172a",
      "textMuted": "#475569",
      "textMutedForeground": "#ffffff",
      "textSubtle": "#5b6b82",
      "textInverse": "#ffffff",
      "border": "#e2e8f0",
      "borderSubtle": "#eef2f7",
      "borderStrong": "#cbd5e1",
      "brand": "#7c3aed",
      "brandText": "#7c3aed",
      "brandHover": "#6d28d9",
      "brandStrong": "#5b21b6",
      "brandForeground": "#ffffff",
      "brandSoft": "#f5f3ff",
      "brandSoftForeground": "#5b21b6",
      "brandSoftBorder": "#ddd6fe",
      "ink": "#1e293b",
      "inkForeground": "#ffffff",
      "teal": "#0f766e",
      "tealForeground": "#ffffff",
      "tealSoft": "#f0fdfa",
      "tealSoftForeground": "#115e59",
      "violet": "#7c3aed",
      "violetForeground": "#ffffff",
      "violetSoft": "#f5f3ff",
      "violetSoftForeground": "#5b21b6",
      "rose": "#be123c",
      "roseForeground": "#ffffff",
      "roseSoft": "#fff1f2",
      "roseSoftForeground": "#9f1239",
      "success": "#047857",
      "successForeground": "#ffffff",
      "successSoft": "#ecfdf5",
      "successSoftForeground": "#065f46",
      "warning": "#b45309",
      "warningSoft": "#fffbeb",
      "warningSoftForeground": "#92400e",
      "danger": "#b91c1c",
      "dangerForeground": "#ffffff",
      "dangerSoft": "#fef2f2",
      "dangerSoftForeground": "#991b1b",
      "info": "#2563eb",
      "infoSoft": "#eff6ff",
      "infoSoftForeground": "#1e40af",
      "star": "#d97706",
      "starForeground": "#ffffff",
      "overlay": "rgba(15, 23, 42, 0.45)",
      "focusRing": "#7c3aed",
      "artScreen": "#151e2e",
      "heroForeground": "#0f172a",
      "heroMutedForeground": "#475569",
      "heroAccent": "#7c3aed"
    },
    "fonts": {
      "display": "Inter",
      "body": "Inter",
      "reading": "Lora"
    },
    "scale": {
      "spaceUnit": 4,
      "control": {
        "height": 36,
        "heightSm": 32,
        "heightLg": 44,
        "paddingX": 12,
        "iconSize": 16
      },
      "pad": {
        "card": 16,
        "cardLg": 24,
        "panel": 20,
        "page": 24
      },
      "gap": {
        "stack": 12,
        "section": 24
      },
      "type": {
        "headingWeight": 700,
        "strongWeight": 600,
        "labelWeight": 500
      }
    },
    "shape": {
      "radius": {
        "chip": 8,
        "control": 10,
        "card": 16,
        "panel": 20,
        "nav": 10
      },
      "border": {
        "control": {
          "width": 1,
          "role": "border"
        },
        "panel": {
          "width": 1,
          "role": "border"
        }
      },
      "shadow": {
        "control": [],
        "controlHover": [],
        "controlActive": [],
        "card": [
          {
            "x": 0,
            "y": 1,
            "blur": 2,
            "spread": 0,
            "color": "rgba(15, 23, 42, 0.06)"
          },
          {
            "x": 0,
            "y": 8,
            "blur": 20,
            "spread": -12,
            "color": "rgba(15, 23, 42, 0.18)"
          }
        ],
        "raised": [
          {
            "x": 0,
            "y": 4,
            "blur": 6,
            "spread": -2,
            "color": "rgba(15, 23, 42, 0.05)"
          },
          {
            "x": 0,
            "y": 12,
            "blur": 24,
            "spread": -6,
            "color": "rgba(15, 23, 42, 0.10)"
          }
        ],
        "popover": [
          {
            "x": 0,
            "y": 8,
            "blur": 16,
            "spread": -8,
            "color": "rgba(15, 23, 42, 0.12)"
          },
          {
            "x": 0,
            "y": 24,
            "blur": 48,
            "spread": -12,
            "color": "rgba(15, 23, 42, 0.18)"
          }
        ],
        "filled": [
          {
            "x": 0,
            "y": 1,
            "blur": 2,
            "spread": 0,
            "color": "rgba(15, 23, 42, 0.06)"
          },
          {
            "x": 0,
            "y": 8,
            "blur": 20,
            "spread": -12,
            "color": "rgba(15, 23, 42, 0.18)"
          }
        ],
        "field": []
      },
      "controlLift": 0,
      "pagePattern": {
        "kind": "none"
      }
    },
    "hasDark": true,
    "dark": {
      "roles": {
        "canvas": "#020617",
        "surface": "#0f172a",
        "surfaceMuted": "#1e293b",
        "surfaceSubtle": "#0b1222",
        "surfaceRaised": "#162033",
        "surfaceInverse": "#f1f5f9",
        "text": "#f8fafc",
        "textMuted": "#cbd5e1",
        "textMutedForeground": "#0f172a",
        "textSubtle": "#94a3b8",
        "textInverse": "#0f172a",
        "border": "#1e293b",
        "borderSubtle": "#172133",
        "borderStrong": "#475569",
        "brand": "#7c3aed",
        "brandText": "#c4b5fd",
        "brandHover": "#6d28d9",
        "brandStrong": "#5b21b6",
        "brandForeground": "#ffffff",
        "brandSoft": "#2e1065",
        "brandSoftForeground": "#ddd6fe",
        "brandSoftBorder": "#5b21b6",
        "ink": "#334155",
        "inkForeground": "#f8fafc",
        "teal": "#2dd4bf",
        "tealForeground": "#0f172a",
        "tealSoft": "#042f2e",
        "tealSoftForeground": "#99f6e4",
        "violet": "#a78bfa",
        "violetForeground": "#0f172a",
        "violetSoft": "#2e1065",
        "violetSoftForeground": "#ddd6fe",
        "rose": "#fb7185",
        "roseForeground": "#0f172a",
        "roseSoft": "#4c0519",
        "roseSoftForeground": "#fecdd3",
        "success": "#34d399",
        "successForeground": "#0f172a",
        "successSoft": "#022c22",
        "successSoftForeground": "#a7f3d0",
        "warning": "#fbbf24",
        "warningSoft": "#451a03",
        "warningSoftForeground": "#fde68a",
        "danger": "#f87171",
        "dangerForeground": "#0f172a",
        "dangerSoft": "#450a0a",
        "dangerSoftForeground": "#fecaca",
        "info": "#60a5fa",
        "infoSoft": "#172554",
        "infoSoftForeground": "#bfdbfe",
        "star": "#fbbf24",
        "starForeground": "#0f172a",
        "overlay": "rgba(2, 6, 23, 0.7)",
        "focusRing": "#a78bfa",
        "artScreen": "#0b1220",
        "heroForeground": "#f8fafc",
        "heroMutedForeground": "#cbd5e1",
        "heroAccent": "#c4b5fd"
      },
      "cssVars": {
        "--font-display": "var(--font-inter), system-ui, sans-serif",
        "--font-body": "var(--font-inter), system-ui, sans-serif",
        "--font-reading": "var(--font-lora), serif",
        "--font-sans": "var(--font-body)",
        "--font-serif": "var(--font-reading)",
        "--radius-chip": "8px",
        "--radius-control": "10px",
        "--radius-card": "16px",
        "--radius-panel": "20px",
        "--radius-nav": "10px",
        "--space-unit": "0.25rem",
        "--control-height": "36px",
        "--control-height-sm": "32px",
        "--control-height-lg": "44px",
        "--control-padding-x": "12px",
        "--control-icon-size": "16px",
        "--pad-card": "1rem",
        "--pad-card-lg": "1.5rem",
        "--pad-panel": "1.25rem",
        "--pad-page": "1.5rem",
        "--gap-stack": "0.75rem",
        "--gap-section": "1.5rem",
        "--weight-heading": "700",
        "--weight-strong": "600",
        "--weight-label": "500",
        "--border-width-control": "1px",
        "--color-border-control": "var(--color-border)",
        "--border-width-panel": "1px",
        "--color-border-panel": "var(--color-border)",
        "--color-border-control-filled": "initial",
        "--shadow-control": "0 0 #0000",
        "--shadow-control-hover": "0 0 #0000",
        "--shadow-control-active": "0 0 #0000",
        "--shadow-card": "0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 20px -12px rgba(15, 23, 42, 0.18)",
        "--shadow-raised": "0 4px 6px -2px rgba(15, 23, 42, 0.05), 0 12px 24px -6px rgba(15, 23, 42, 0.10)",
        "--shadow-popover": "0 8px 16px -8px rgba(15, 23, 42, 0.12), 0 24px 48px -12px rgba(15, 23, 42, 0.18)",
        "--shadow-filled": "0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 20px -12px rgba(15, 23, 42, 0.18)",
        "--shadow-field": "0 0 #0000",
        "--control-lift": "0",
        "--page-pattern": "none",
        "--page-pattern-size": "0",
        "--color-canvas": "#020617",
        "--color-surface": "#0f172a",
        "--color-surface-muted": "#1e293b",
        "--color-surface-subtle": "#0b1222",
        "--color-surface-raised": "#162033",
        "--color-surface-inverse": "#f1f5f9",
        "--color-text": "#f8fafc",
        "--color-text-muted": "#cbd5e1",
        "--color-text-muted-foreground": "#0f172a",
        "--color-text-subtle": "#94a3b8",
        "--color-text-inverse": "#0f172a",
        "--color-border": "#1e293b",
        "--color-border-subtle": "#172133",
        "--color-border-strong": "#475569",
        "--color-brand": "#7c3aed",
        "--color-brand-text": "#c4b5fd",
        "--color-brand-hover": "#6d28d9",
        "--color-brand-strong": "#5b21b6",
        "--color-brand-foreground": "#ffffff",
        "--color-brand-soft": "#2e1065",
        "--color-brand-soft-foreground": "#ddd6fe",
        "--color-brand-soft-border": "#5b21b6",
        "--color-ink": "#334155",
        "--color-ink-foreground": "#f8fafc",
        "--color-teal": "#2dd4bf",
        "--color-teal-foreground": "#0f172a",
        "--color-teal-soft": "#042f2e",
        "--color-teal-soft-foreground": "#99f6e4",
        "--color-violet": "#a78bfa",
        "--color-violet-foreground": "#0f172a",
        "--color-violet-soft": "#2e1065",
        "--color-violet-soft-foreground": "#ddd6fe",
        "--color-rose": "#fb7185",
        "--color-rose-foreground": "#0f172a",
        "--color-rose-soft": "#4c0519",
        "--color-rose-soft-foreground": "#fecdd3",
        "--color-success": "#34d399",
        "--color-success-foreground": "#0f172a",
        "--color-success-soft": "#022c22",
        "--color-success-soft-foreground": "#a7f3d0",
        "--color-warning": "#fbbf24",
        "--color-warning-soft": "#451a03",
        "--color-warning-soft-foreground": "#fde68a",
        "--color-danger": "#f87171",
        "--color-danger-foreground": "#0f172a",
        "--color-danger-soft": "#450a0a",
        "--color-danger-soft-foreground": "#fecaca",
        "--color-info": "#60a5fa",
        "--color-info-soft": "#172554",
        "--color-info-soft-foreground": "#bfdbfe",
        "--color-star": "#fbbf24",
        "--color-star-foreground": "#0f172a",
        "--color-overlay": "rgba(2, 6, 23, 0.7)",
        "--color-focus-ring": "#a78bfa",
        "--color-art-screen": "#0b1220",
        "--color-hero-foreground": "#f8fafc",
        "--color-hero-muted-foreground": "#cbd5e1",
        "--color-hero-accent": "#c4b5fd",
        "--gradient-hero": "linear-gradient(105deg, #2e1065 0%, #1e1b4b 45%, #042f2e 100%)",
        "--gradient-brand": "linear-gradient(120deg, #6d28d9 0%, #5b21b6 55%, #2e1065 100%)",
        "--color-brand-hover-text": "var(--color-brand-text)",
        "--shadow-focus-select": "var(--shadow-focus)"
      }
    },
    "cssVars": {
      "--font-display": "var(--font-inter), system-ui, sans-serif",
      "--font-body": "var(--font-inter), system-ui, sans-serif",
      "--font-reading": "var(--font-lora), serif",
      "--font-sans": "var(--font-body)",
      "--font-serif": "var(--font-reading)",
      "--radius-chip": "8px",
      "--radius-control": "10px",
      "--radius-card": "16px",
      "--radius-panel": "20px",
      "--radius-nav": "10px",
      "--space-unit": "0.25rem",
      "--control-height": "36px",
      "--control-height-sm": "32px",
      "--control-height-lg": "44px",
      "--control-padding-x": "12px",
      "--control-icon-size": "16px",
      "--pad-card": "1rem",
      "--pad-card-lg": "1.5rem",
      "--pad-panel": "1.25rem",
      "--pad-page": "1.5rem",
      "--gap-stack": "0.75rem",
      "--gap-section": "1.5rem",
      "--weight-heading": "700",
      "--weight-strong": "600",
      "--weight-label": "500",
      "--border-width-control": "1px",
      "--color-border-control": "var(--color-border)",
      "--border-width-panel": "1px",
      "--color-border-panel": "var(--color-border)",
      "--color-border-control-filled": "initial",
      "--shadow-control": "0 0 #0000",
      "--shadow-control-hover": "0 0 #0000",
      "--shadow-control-active": "0 0 #0000",
      "--shadow-card": "0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 20px -12px rgba(15, 23, 42, 0.18)",
      "--shadow-raised": "0 4px 6px -2px rgba(15, 23, 42, 0.05), 0 12px 24px -6px rgba(15, 23, 42, 0.10)",
      "--shadow-popover": "0 8px 16px -8px rgba(15, 23, 42, 0.12), 0 24px 48px -12px rgba(15, 23, 42, 0.18)",
      "--shadow-filled": "0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 20px -12px rgba(15, 23, 42, 0.18)",
      "--shadow-field": "0 0 #0000",
      "--control-lift": "0",
      "--page-pattern": "none",
      "--page-pattern-size": "0",
      "--color-canvas": "#faf9ff",
      "--color-surface": "#ffffff",
      "--color-surface-muted": "#f1f5f9",
      "--color-surface-subtle": "#f8fafc",
      "--color-surface-raised": "#ffffff",
      "--color-surface-inverse": "#0f172a",
      "--color-text": "#0f172a",
      "--color-text-muted": "#475569",
      "--color-text-muted-foreground": "#ffffff",
      "--color-text-subtle": "#5b6b82",
      "--color-text-inverse": "#ffffff",
      "--color-border": "#e2e8f0",
      "--color-border-subtle": "#eef2f7",
      "--color-border-strong": "#cbd5e1",
      "--color-brand": "#7c3aed",
      "--color-brand-text": "#7c3aed",
      "--color-brand-hover": "#6d28d9",
      "--color-brand-strong": "#5b21b6",
      "--color-brand-foreground": "#ffffff",
      "--color-brand-soft": "#f5f3ff",
      "--color-brand-soft-foreground": "#5b21b6",
      "--color-brand-soft-border": "#ddd6fe",
      "--color-ink": "#1e293b",
      "--color-ink-foreground": "#ffffff",
      "--color-teal": "#0f766e",
      "--color-teal-foreground": "#ffffff",
      "--color-teal-soft": "#f0fdfa",
      "--color-teal-soft-foreground": "#115e59",
      "--color-violet": "#7c3aed",
      "--color-violet-foreground": "#ffffff",
      "--color-violet-soft": "#f5f3ff",
      "--color-violet-soft-foreground": "#5b21b6",
      "--color-rose": "#be123c",
      "--color-rose-foreground": "#ffffff",
      "--color-rose-soft": "#fff1f2",
      "--color-rose-soft-foreground": "#9f1239",
      "--color-success": "#047857",
      "--color-success-foreground": "#ffffff",
      "--color-success-soft": "#ecfdf5",
      "--color-success-soft-foreground": "#065f46",
      "--color-warning": "#b45309",
      "--color-warning-soft": "#fffbeb",
      "--color-warning-soft-foreground": "#92400e",
      "--color-danger": "#b91c1c",
      "--color-danger-foreground": "#ffffff",
      "--color-danger-soft": "#fef2f2",
      "--color-danger-soft-foreground": "#991b1b",
      "--color-info": "#2563eb",
      "--color-info-soft": "#eff6ff",
      "--color-info-soft-foreground": "#1e40af",
      "--color-star": "#d97706",
      "--color-star-foreground": "#ffffff",
      "--color-overlay": "rgba(15, 23, 42, 0.45)",
      "--color-focus-ring": "#7c3aed",
      "--color-art-screen": "#151e2e",
      "--color-hero-foreground": "#0f172a",
      "--color-hero-muted-foreground": "#475569",
      "--color-hero-accent": "#7c3aed",
      "--gradient-hero": "linear-gradient(105deg, #ede9fe 0%, #f5f3ff 45%, #ccfbf1 100%)",
      "--gradient-brand": "linear-gradient(120deg, #7c3aed 0%, #6d28d9 55%, #4c1d95 100%)",
      "--color-brand-hover-text": "var(--color-brand-hover)",
      "--shadow-focus-select": "var(--shadow-focus)",
      "--background": "#faf9ff",
      "--foreground": "#0f172a",
      "--card": "#ffffff",
      "--card-foreground": "#0f172a",
      "--popover": "#ffffff",
      "--popover-foreground": "#0f172a",
      "--primary": "#7c3aed",
      "--primary-foreground": "#ffffff",
      "--ink": "#1e293b",
      "--ink-foreground": "#ffffff",
      "--secondary": "#f8fafc",
      "--secondary-foreground": "#0f172a",
      "--muted": "#f1f5f9",
      "--muted-foreground": "#475569",
      "--accent": "#f5f3ff",
      "--accent-foreground": "#5b21b6",
      "--destructive": "#b91c1c",
      "--destructive-foreground": "#ffffff",
      "--destructive-surface": "#fef2f2",
      "--destructive-soft-foreground": "#991b1b",
      "--border": "#e2e8f0",
      "--input": "#cbd5e1",
      "--ring": "#7c3aed",
      "--overlay": "rgba(15, 23, 42, 0.45)",
      "--violet": "#7c3aed",
      "--violet-foreground": "#5b21b6",
      "--violet-surface": "#f5f3ff",
      "--rose": "#be123c",
      "--rose-surface": "#fff1f2",
      "--teal": "#0f766e",
      "--teal-surface": "#f0fdfa",
      "--accent-teal": "#0f766e",
      "--accent-navy": "#1e293b",
      "--surface-tint": "#f8fafc",
      "--surface-raised": "#ffffff",
      "--success": "#047857",
      "--success-foreground": "#065f46",
      "--success-surface": "#ecfdf5",
      "--warning": "#b45309",
      "--warning-foreground": "#92400e",
      "--warning-surface": "#fffbeb",
      "--star": "#d97706",
      "--flashcard": "#7c3aed",
      "--info": "#2563eb",
      "--info-foreground": "#1e40af",
      "--info-surface": "#eff6ff"
    }
  },
  "friendly": {
    "id": "friendly",
    "label": "Friendly",
    "description": "Soft indigo and cream with rounded corners and gentle shadows.",
    "colorScheme": "light",
    "roles": {
      "canvas": "#fdfaf4",
      "surface": "#ffffff",
      "surfaceMuted": "#eeeffa",
      "surfaceSubtle": "#eeeffa",
      "surfaceRaised": "#ffffff",
      "surfaceInverse": "#161929",
      "text": "#161929",
      "textMuted": "#5d6174",
      "textMutedForeground": "#ffffff",
      "textSubtle": "#6c7184",
      "textInverse": "#fcfcfc",
      "border": "#dcdde8",
      "borderSubtle": "#e2e4ef",
      "borderStrong": "#b9bcd1",
      "brand": "#555de3",
      "brandText": "#555de3",
      "brandHover": "#4446cb",
      "brandStrong": "#3738ac",
      "brandForeground": "#ffffff",
      "brandSoft": "#fddb7c",
      "brandSoftForeground": "#844100",
      "brandSoftBorder": "#e2c162",
      "ink": "#262c47",
      "inkForeground": "#fcfcfc",
      "teal": "#00857f",
      "tealForeground": "#ffffff",
      "tealSoft": "#dcf9f6",
      "tealSoftForeground": "#005551",
      "violet": "#8c4bc8",
      "violetForeground": "#ffffff",
      "violetSoft": "#f3eaff",
      "violetSoftForeground": "#5d258b",
      "rose": "#cc5cc5",
      "roseForeground": "#ffffff",
      "roseSoft": "#fbe8f8",
      "roseSoftForeground": "#83297e",
      "success": "#03804a",
      "successForeground": "#ffffff",
      "successSoft": "#defae6",
      "successSoftForeground": "#00572e",
      "warning": "#a26000",
      "warningSoft": "#fff4d0",
      "warningSoftForeground": "#733d00",
      "danger": "#d1272f",
      "dangerForeground": "#ffffff",
      "dangerSoft": "#ffebe8",
      "dangerSoftForeground": "#a20519",
      "info": "#2170b4",
      "infoSoft": "#e0f1ff",
      "infoSoftForeground": "#004e95",
      "star": "#c96a00",
      "starForeground": "#ffffff",
      "overlay": "rgba(30, 27, 75, 0.45)",
      "focusRing": "#555de3",
      "artScreen": "#151e2e",
      "heroForeground": "#ffffff",
      "heroMutedForeground": "#fafaff",
      "heroAccent": "#fef3c7"
    },
    "fonts": {
      "display": "Bricolage Grotesque",
      "body": "Nunito Sans",
      "reading": "Nunito Sans"
    },
    "scale": {
      "spaceUnit": 4,
      "control": {
        "height": 40,
        "heightSm": 36,
        "heightLg": 48,
        "paddingX": 16,
        "iconSize": 16
      },
      "pad": {
        "card": 20,
        "cardLg": 32,
        "panel": 24,
        "page": 20
      },
      "gap": {
        "stack": 16,
        "section": 20
      },
      "type": {
        "headingWeight": 700,
        "strongWeight": 600,
        "labelWeight": 500
      }
    },
    "shape": {
      "radius": {
        "chip": 8,
        "control": 16,
        "card": 20,
        "panel": 20,
        "nav": 32
      },
      "border": {
        "control": {
          "width": 1,
          "role": "border"
        },
        "panel": {
          "width": 1,
          "role": "borderSubtle"
        }
      },
      "shadow": {
        "control": [
          {
            "x": 0,
            "y": 1,
            "blur": 2,
            "spread": 0,
            "opacity": 0.1,
            "role": "ink"
          }
        ],
        "controlHover": [
          {
            "x": 0,
            "y": 4,
            "blur": 12,
            "spread": 0,
            "opacity": 0.18,
            "role": "brand"
          }
        ],
        "controlActive": [
          {
            "x": 0,
            "y": 1,
            "blur": 2,
            "spread": 0,
            "opacity": 0.1,
            "role": "ink"
          }
        ],
        "card": [],
        "raised": [
          {
            "x": 0,
            "y": 4,
            "blur": 12,
            "spread": 0,
            "opacity": 0.08,
            "role": "ink"
          }
        ],
        "popover": [
          {
            "x": 0,
            "y": 8,
            "blur": 24,
            "spread": 0,
            "opacity": 0.14,
            "role": "ink"
          }
        ],
        "filled": [],
        "field": [
          {
            "x": 0,
            "y": 1,
            "blur": 2,
            "spread": 0,
            "role": "ink",
            "opacity": 0.1
          }
        ]
      },
      "controlLift": 0,
      "pagePattern": {
        "kind": "none"
      }
    },
    "hasDark": true,
    "dark": {
      "roles": {
        "canvas": "#14122b",
        "surface": "#1d1a3a",
        "surfaceMuted": "#2a2650",
        "surfaceSubtle": "#231f45",
        "surfaceRaised": "#26234a",
        "surfaceInverse": "#f4f1ff",
        "text": "#f4f1ff",
        "textMuted": "#c9c4ea",
        "textMutedForeground": "#14122b",
        "textSubtle": "#a9a3d6",
        "textInverse": "#14122b",
        "border": "#3a3566",
        "borderSubtle": "#2e2a55",
        "borderStrong": "#5b5490",
        "brand": "#5b52e0",
        "brandText": "#c4bfff",
        "brandHover": "#8a84ff",
        "brandStrong": "#5b52d6",
        "brandForeground": "#ffffff",
        "brandSoft": "#2e2a66",
        "brandSoftForeground": "#e0dcff",
        "brandSoftBorder": "#4a4590",
        "ink": "#4b4590",
        "inkForeground": "#ffffff",
        "teal": "#5eead4",
        "tealForeground": "#14122b",
        "tealSoft": "#123c3a",
        "tealSoftForeground": "#b8f5ea",
        "violet": "#b9a6ff",
        "violetForeground": "#14122b",
        "violetSoft": "#332a5c",
        "violetSoftForeground": "#e4dcff",
        "rose": "#ff9ec0",
        "roseForeground": "#14122b",
        "roseSoft": "#4a1f35",
        "roseSoftForeground": "#ffd6e6",
        "success": "#6ee7a8",
        "successForeground": "#14122b",
        "successSoft": "#15382c",
        "successSoftForeground": "#c9f7dd",
        "warning": "#ffd166",
        "warningSoft": "#46361a",
        "warningSoftForeground": "#ffe9b0",
        "danger": "#ff8a8a",
        "dangerForeground": "#14122b",
        "dangerSoft": "#4a1f24",
        "dangerSoftForeground": "#ffd5d5",
        "info": "#8fc3ff",
        "infoSoft": "#1d2f4d",
        "infoSoftForeground": "#d4e8ff",
        "star": "#ffd166",
        "starForeground": "#14122b",
        "overlay": "rgba(8, 6, 25, 0.7)",
        "focusRing": "#a9a2ff",
        "artScreen": "#0b1220",
        "heroForeground": "#f4f1ff",
        "heroMutedForeground": "#c9c4ea",
        "heroAccent": "#c4bfff"
      },
      "cssVars": {
        "--font-display": "var(--font-bricolage), system-ui, sans-serif",
        "--font-body": "var(--font-nunito-sans), system-ui, sans-serif",
        "--font-reading": "var(--font-nunito-sans), system-ui, sans-serif",
        "--font-sans": "var(--font-body)",
        "--font-serif": "var(--font-reading)",
        "--radius-chip": "8px",
        "--radius-control": "16px",
        "--radius-card": "20px",
        "--radius-panel": "20px",
        "--radius-nav": "32px",
        "--space-unit": "0.25rem",
        "--control-height": "40px",
        "--control-height-sm": "36px",
        "--control-height-lg": "48px",
        "--control-padding-x": "16px",
        "--control-icon-size": "16px",
        "--pad-card": "1.25rem",
        "--pad-card-lg": "2rem",
        "--pad-panel": "1.5rem",
        "--pad-page": "1.25rem",
        "--gap-stack": "1rem",
        "--gap-section": "1.25rem",
        "--weight-heading": "700",
        "--weight-strong": "600",
        "--weight-label": "500",
        "--border-width-control": "1px",
        "--color-border-control": "var(--color-border)",
        "--border-width-panel": "1px",
        "--color-border-panel": "var(--color-border-subtle)",
        "--color-border-control-filled": "initial",
        "--shadow-control": "0 1px 2px color-mix(in srgb, var(--color-ink) 10%, transparent)",
        "--shadow-control-hover": "0 4px 12px color-mix(in srgb, var(--color-brand) 18%, transparent)",
        "--shadow-control-active": "0 1px 2px color-mix(in srgb, var(--color-ink) 10%, transparent)",
        "--shadow-card": "0 0 #0000",
        "--shadow-raised": "0 4px 12px color-mix(in srgb, var(--color-ink) 8%, transparent)",
        "--shadow-popover": "0 8px 24px color-mix(in srgb, var(--color-ink) 14%, transparent)",
        "--shadow-filled": "0 0 #0000",
        "--shadow-field": "0 1px 2px color-mix(in srgb, var(--color-ink) 10%, transparent)",
        "--control-lift": "0",
        "--page-pattern": "none",
        "--page-pattern-size": "0",
        "--color-canvas": "#14122b",
        "--color-surface": "#1d1a3a",
        "--color-surface-muted": "#2a2650",
        "--color-surface-subtle": "#231f45",
        "--color-surface-raised": "#26234a",
        "--color-surface-inverse": "#f4f1ff",
        "--color-text": "#f4f1ff",
        "--color-text-muted": "#c9c4ea",
        "--color-text-muted-foreground": "#14122b",
        "--color-text-subtle": "#a9a3d6",
        "--color-text-inverse": "#14122b",
        "--color-border": "#3a3566",
        "--color-border-subtle": "#2e2a55",
        "--color-border-strong": "#5b5490",
        "--color-brand": "#5b52e0",
        "--color-brand-text": "#c4bfff",
        "--color-brand-hover": "#8a84ff",
        "--color-brand-strong": "#5b52d6",
        "--color-brand-foreground": "#ffffff",
        "--color-brand-soft": "#2e2a66",
        "--color-brand-soft-foreground": "#e0dcff",
        "--color-brand-soft-border": "#4a4590",
        "--color-ink": "#4b4590",
        "--color-ink-foreground": "#ffffff",
        "--color-teal": "#5eead4",
        "--color-teal-foreground": "#14122b",
        "--color-teal-soft": "#123c3a",
        "--color-teal-soft-foreground": "#b8f5ea",
        "--color-violet": "#b9a6ff",
        "--color-violet-foreground": "#14122b",
        "--color-violet-soft": "#332a5c",
        "--color-violet-soft-foreground": "#e4dcff",
        "--color-rose": "#ff9ec0",
        "--color-rose-foreground": "#14122b",
        "--color-rose-soft": "#4a1f35",
        "--color-rose-soft-foreground": "#ffd6e6",
        "--color-success": "#6ee7a8",
        "--color-success-foreground": "#14122b",
        "--color-success-soft": "#15382c",
        "--color-success-soft-foreground": "#c9f7dd",
        "--color-warning": "#ffd166",
        "--color-warning-soft": "#46361a",
        "--color-warning-soft-foreground": "#ffe9b0",
        "--color-danger": "#ff8a8a",
        "--color-danger-foreground": "#14122b",
        "--color-danger-soft": "#4a1f24",
        "--color-danger-soft-foreground": "#ffd5d5",
        "--color-info": "#8fc3ff",
        "--color-info-soft": "#1d2f4d",
        "--color-info-soft-foreground": "#d4e8ff",
        "--color-star": "#ffd166",
        "--color-star-foreground": "#14122b",
        "--color-overlay": "rgba(8, 6, 25, 0.7)",
        "--color-focus-ring": "#a9a2ff",
        "--color-art-screen": "#0b1220",
        "--color-hero-foreground": "#f4f1ff",
        "--color-hero-muted-foreground": "#c9c4ea",
        "--color-hero-accent": "#c4bfff",
        "--gradient-hero": "linear-gradient(135deg, #3b2f7a 0%, #5a2c5e 100%)",
        "--gradient-brand": "linear-gradient(120deg, #5b52e0 0%, #4b43c9 100%)",
        "--color-brand-hover-text": "var(--color-brand-text)",
        "--shadow-focus-select": "var(--shadow-focus)"
      }
    },
    "cssVars": {
      "--font-display": "var(--font-bricolage), system-ui, sans-serif",
      "--font-body": "var(--font-nunito-sans), system-ui, sans-serif",
      "--font-reading": "var(--font-nunito-sans), system-ui, sans-serif",
      "--font-sans": "var(--font-body)",
      "--font-serif": "var(--font-reading)",
      "--radius-chip": "8px",
      "--radius-control": "16px",
      "--radius-card": "20px",
      "--radius-panel": "20px",
      "--radius-nav": "32px",
      "--space-unit": "0.25rem",
      "--control-height": "40px",
      "--control-height-sm": "36px",
      "--control-height-lg": "48px",
      "--control-padding-x": "16px",
      "--control-icon-size": "16px",
      "--pad-card": "1.25rem",
      "--pad-card-lg": "2rem",
      "--pad-panel": "1.5rem",
      "--pad-page": "1.25rem",
      "--gap-stack": "1rem",
      "--gap-section": "1.25rem",
      "--weight-heading": "700",
      "--weight-strong": "600",
      "--weight-label": "500",
      "--border-width-control": "1px",
      "--color-border-control": "var(--color-border)",
      "--border-width-panel": "1px",
      "--color-border-panel": "var(--color-border-subtle)",
      "--color-border-control-filled": "initial",
      "--shadow-control": "0 1px 2px color-mix(in srgb, var(--color-ink) 10%, transparent)",
      "--shadow-control-hover": "0 4px 12px color-mix(in srgb, var(--color-brand) 18%, transparent)",
      "--shadow-control-active": "0 1px 2px color-mix(in srgb, var(--color-ink) 10%, transparent)",
      "--shadow-card": "0 0 #0000",
      "--shadow-raised": "0 4px 12px color-mix(in srgb, var(--color-ink) 8%, transparent)",
      "--shadow-popover": "0 8px 24px color-mix(in srgb, var(--color-ink) 14%, transparent)",
      "--shadow-filled": "0 0 #0000",
      "--shadow-field": "0 1px 2px color-mix(in srgb, var(--color-ink) 10%, transparent)",
      "--control-lift": "0",
      "--page-pattern": "none",
      "--page-pattern-size": "0",
      "--color-canvas": "#fdfaf4",
      "--color-surface": "#ffffff",
      "--color-surface-muted": "#eeeffa",
      "--color-surface-subtle": "#eeeffa",
      "--color-surface-raised": "#ffffff",
      "--color-surface-inverse": "#161929",
      "--color-text": "#161929",
      "--color-text-muted": "#5d6174",
      "--color-text-muted-foreground": "#ffffff",
      "--color-text-subtle": "#6c7184",
      "--color-text-inverse": "#fcfcfc",
      "--color-border": "#dcdde8",
      "--color-border-subtle": "#e2e4ef",
      "--color-border-strong": "#b9bcd1",
      "--color-brand": "#555de3",
      "--color-brand-text": "#555de3",
      "--color-brand-hover": "#4446cb",
      "--color-brand-strong": "#3738ac",
      "--color-brand-foreground": "#ffffff",
      "--color-brand-soft": "#fddb7c",
      "--color-brand-soft-foreground": "#844100",
      "--color-brand-soft-border": "#e2c162",
      "--color-ink": "#262c47",
      "--color-ink-foreground": "#fcfcfc",
      "--color-teal": "#00857f",
      "--color-teal-foreground": "#ffffff",
      "--color-teal-soft": "#dcf9f6",
      "--color-teal-soft-foreground": "#005551",
      "--color-violet": "#8c4bc8",
      "--color-violet-foreground": "#ffffff",
      "--color-violet-soft": "#f3eaff",
      "--color-violet-soft-foreground": "#5d258b",
      "--color-rose": "#cc5cc5",
      "--color-rose-foreground": "#ffffff",
      "--color-rose-soft": "#fbe8f8",
      "--color-rose-soft-foreground": "#83297e",
      "--color-success": "#03804a",
      "--color-success-foreground": "#ffffff",
      "--color-success-soft": "#defae6",
      "--color-success-soft-foreground": "#00572e",
      "--color-warning": "#a26000",
      "--color-warning-soft": "#fff4d0",
      "--color-warning-soft-foreground": "#733d00",
      "--color-danger": "#d1272f",
      "--color-danger-foreground": "#ffffff",
      "--color-danger-soft": "#ffebe8",
      "--color-danger-soft-foreground": "#a20519",
      "--color-info": "#2170b4",
      "--color-info-soft": "#e0f1ff",
      "--color-info-soft-foreground": "#004e95",
      "--color-star": "#c96a00",
      "--color-star-foreground": "#ffffff",
      "--color-overlay": "rgba(30, 27, 75, 0.45)",
      "--color-focus-ring": "#555de3",
      "--color-art-screen": "#151e2e",
      "--color-hero-foreground": "#ffffff",
      "--color-hero-muted-foreground": "#fafaff",
      "--color-hero-accent": "#fef3c7",
      "--gradient-hero": "linear-gradient(135deg, #555de3 0%, #cc5cc5 100%)",
      "--gradient-brand": "linear-gradient(120deg, #555de3 0%, #3738ac 100%)",
      "--color-brand-hover-text": "var(--color-brand-hover)",
      "--shadow-focus-select": "var(--shadow-focus)",
      "--background": "#fdfaf4",
      "--foreground": "#161929",
      "--card": "#ffffff",
      "--card-foreground": "#161929",
      "--popover": "#ffffff",
      "--popover-foreground": "#161929",
      "--primary": "#555de3",
      "--primary-foreground": "#ffffff",
      "--ink": "#262c47",
      "--ink-foreground": "#fcfcfc",
      "--secondary": "#eeeffa",
      "--secondary-foreground": "#161929",
      "--muted": "#eeeffa",
      "--muted-foreground": "#5d6174",
      "--accent": "#fddb7c",
      "--accent-foreground": "#844100",
      "--destructive": "#d1272f",
      "--destructive-foreground": "#ffffff",
      "--destructive-surface": "#ffebe8",
      "--destructive-soft-foreground": "#a20519",
      "--border": "#dcdde8",
      "--input": "#b9bcd1",
      "--ring": "#555de3",
      "--overlay": "rgba(30, 27, 75, 0.45)",
      "--violet": "#8c4bc8",
      "--violet-foreground": "#5d258b",
      "--violet-surface": "#f3eaff",
      "--rose": "#cc5cc5",
      "--rose-surface": "#fbe8f8",
      "--teal": "#00857f",
      "--teal-surface": "#dcf9f6",
      "--accent-teal": "#00857f",
      "--accent-navy": "#262c47",
      "--surface-tint": "#eeeffa",
      "--surface-raised": "#ffffff",
      "--success": "#03804a",
      "--success-foreground": "#00572e",
      "--success-surface": "#defae6",
      "--warning": "#a26000",
      "--warning-foreground": "#733d00",
      "--warning-surface": "#fff4d0",
      "--star": "#c96a00",
      "--flashcard": "#8c4bc8",
      "--info": "#2170b4",
      "--info-foreground": "#004e95",
      "--info-surface": "#e0f1ff"
    }
  },
  "mytutor-contrast": {
    "id": "mytutor-contrast",
    "label": "High contrast",
    "description": "Maximum contrast for low-vision learners.",
    "colorScheme": "light",
    "roles": {
      "canvas": "#ffffff",
      "surface": "#ffffff",
      "surfaceMuted": "#f2f4f7",
      "surfaceSubtle": "#f7f8fa",
      "surfaceRaised": "#ffffff",
      "surfaceInverse": "#000000",
      "text": "#000000",
      "textMuted": "#1f2937",
      "textMutedForeground": "#ffffff",
      "textSubtle": "#374151",
      "textInverse": "#ffffff",
      "border": "#4b5563",
      "borderSubtle": "#6b7280",
      "borderStrong": "#1f2937",
      "brand": "#5b21b6",
      "brandText": "#5b21b6",
      "brandHover": "#4c1d95",
      "brandStrong": "#2e1065",
      "brandForeground": "#ffffff",
      "brandSoft": "#ede9fe",
      "brandSoftForeground": "#4c1d95",
      "brandSoftBorder": "#5b21b6",
      "ink": "#000000",
      "inkForeground": "#ffffff",
      "teal": "#115e59",
      "tealForeground": "#ffffff",
      "tealSoft": "#ecfdf5",
      "tealSoftForeground": "#064e3b",
      "violet": "#5b21b6",
      "violetForeground": "#ffffff",
      "violetSoft": "#ede9fe",
      "violetSoftForeground": "#4c1d95",
      "rose": "#9f1239",
      "roseForeground": "#ffffff",
      "roseSoft": "#fff1f2",
      "roseSoftForeground": "#881337",
      "success": "#065f46",
      "successForeground": "#ffffff",
      "successSoft": "#ecfdf5",
      "successSoftForeground": "#064e3b",
      "warning": "#92400e",
      "warningSoft": "#fffbeb",
      "warningSoftForeground": "#78350f",
      "danger": "#991b1b",
      "dangerForeground": "#ffffff",
      "dangerSoft": "#fef2f2",
      "dangerSoftForeground": "#7f1d1d",
      "info": "#1e40af",
      "infoSoft": "#eff6ff",
      "infoSoftForeground": "#1e3a8a",
      "star": "#92400e",
      "starForeground": "#ffffff",
      "overlay": "rgba(0, 0, 0, 0.55)",
      "focusRing": "#5b21b6",
      "artScreen": "#151e2e",
      "heroForeground": "#000000",
      "heroMutedForeground": "#1f2937",
      "heroAccent": "#5b21b6"
    },
    "fonts": {
      "display": "Inter",
      "body": "Inter",
      "reading": "Lora"
    },
    "scale": {
      "spaceUnit": 4,
      "control": {
        "height": 36,
        "heightSm": 32,
        "heightLg": 44,
        "paddingX": 12,
        "iconSize": 16
      },
      "pad": {
        "card": 16,
        "cardLg": 24,
        "panel": 20,
        "page": 24
      },
      "gap": {
        "stack": 12,
        "section": 24
      },
      "type": {
        "headingWeight": 700,
        "strongWeight": 600,
        "labelWeight": 500
      }
    },
    "shape": {
      "radius": {
        "chip": 8,
        "control": 10,
        "card": 16,
        "panel": 20,
        "nav": 10
      },
      "border": {
        "control": {
          "width": 1,
          "role": "border"
        },
        "panel": {
          "width": 1,
          "role": "border"
        }
      },
      "shadow": {
        "control": [],
        "controlHover": [],
        "controlActive": [],
        "card": [
          {
            "x": 0,
            "y": 1,
            "blur": 2,
            "spread": 0,
            "color": "rgba(15, 23, 42, 0.06)"
          },
          {
            "x": 0,
            "y": 8,
            "blur": 20,
            "spread": -12,
            "color": "rgba(15, 23, 42, 0.18)"
          }
        ],
        "raised": [
          {
            "x": 0,
            "y": 4,
            "blur": 6,
            "spread": -2,
            "color": "rgba(15, 23, 42, 0.05)"
          },
          {
            "x": 0,
            "y": 12,
            "blur": 24,
            "spread": -6,
            "color": "rgba(15, 23, 42, 0.10)"
          }
        ],
        "popover": [
          {
            "x": 0,
            "y": 8,
            "blur": 16,
            "spread": -8,
            "color": "rgba(15, 23, 42, 0.12)"
          },
          {
            "x": 0,
            "y": 24,
            "blur": 48,
            "spread": -12,
            "color": "rgba(15, 23, 42, 0.18)"
          }
        ],
        "filled": [
          {
            "x": 0,
            "y": 1,
            "blur": 2,
            "spread": 0,
            "color": "rgba(15, 23, 42, 0.06)"
          },
          {
            "x": 0,
            "y": 8,
            "blur": 20,
            "spread": -12,
            "color": "rgba(15, 23, 42, 0.18)"
          }
        ],
        "field": []
      },
      "controlLift": 0,
      "pagePattern": {
        "kind": "none"
      }
    },
    "hasDark": true,
    "dark": {
      "roles": {
        "canvas": "#000000",
        "surface": "#000000",
        "surfaceMuted": "#1a1a1a",
        "surfaceSubtle": "#0a0a0a",
        "surfaceRaised": "#111111",
        "surfaceInverse": "#ffffff",
        "text": "#ffffff",
        "textMuted": "#e5e7eb",
        "textMutedForeground": "#000000",
        "textSubtle": "#d1d5db",
        "textInverse": "#000000",
        "border": "#9ca3af",
        "borderSubtle": "#6b7280",
        "borderStrong": "#d1d5db",
        "brand": "#6d28d9",
        "brandText": "#c4b5fd",
        "brandHover": "#5b21b6",
        "brandStrong": "#4c1d95",
        "brandForeground": "#ffffff",
        "brandSoft": "#2e1065",
        "brandSoftForeground": "#ffffff",
        "brandSoftBorder": "#a78bfa",
        "ink": "#262626",
        "inkForeground": "#ffffff",
        "teal": "#5eead4",
        "tealForeground": "#000000",
        "tealSoft": "#042f2e",
        "tealSoftForeground": "#ccfbf1",
        "violet": "#c4b5fd",
        "violetForeground": "#000000",
        "violetSoft": "#2e1065",
        "violetSoftForeground": "#ede9fe",
        "rose": "#fda4af",
        "roseForeground": "#000000",
        "roseSoft": "#4c0519",
        "roseSoftForeground": "#ffe4e6",
        "success": "#6ee7b7",
        "successForeground": "#000000",
        "successSoft": "#022c22",
        "successSoftForeground": "#d1fae5",
        "warning": "#fcd34d",
        "warningSoft": "#451a03",
        "warningSoftForeground": "#fef3c7",
        "danger": "#fca5a5",
        "dangerForeground": "#000000",
        "dangerSoft": "#450a0a",
        "dangerSoftForeground": "#fee2e2",
        "info": "#93c5fd",
        "infoSoft": "#172554",
        "infoSoftForeground": "#dbeafe",
        "star": "#fcd34d",
        "starForeground": "#000000",
        "overlay": "rgba(0, 0, 0, 0.75)",
        "focusRing": "#facc15",
        "artScreen": "#0b1220",
        "heroForeground": "#ffffff",
        "heroMutedForeground": "#e5e7eb",
        "heroAccent": "#c4b5fd"
      },
      "cssVars": {
        "--font-display": "var(--font-inter), system-ui, sans-serif",
        "--font-body": "var(--font-inter), system-ui, sans-serif",
        "--font-reading": "var(--font-lora), serif",
        "--font-sans": "var(--font-body)",
        "--font-serif": "var(--font-reading)",
        "--radius-chip": "8px",
        "--radius-control": "10px",
        "--radius-card": "16px",
        "--radius-panel": "20px",
        "--radius-nav": "10px",
        "--space-unit": "0.25rem",
        "--control-height": "36px",
        "--control-height-sm": "32px",
        "--control-height-lg": "44px",
        "--control-padding-x": "12px",
        "--control-icon-size": "16px",
        "--pad-card": "1rem",
        "--pad-card-lg": "1.5rem",
        "--pad-panel": "1.25rem",
        "--pad-page": "1.5rem",
        "--gap-stack": "0.75rem",
        "--gap-section": "1.5rem",
        "--weight-heading": "700",
        "--weight-strong": "600",
        "--weight-label": "500",
        "--border-width-control": "1px",
        "--color-border-control": "var(--color-border)",
        "--border-width-panel": "1px",
        "--color-border-panel": "var(--color-border)",
        "--color-border-control-filled": "initial",
        "--shadow-control": "0 0 #0000",
        "--shadow-control-hover": "0 0 #0000",
        "--shadow-control-active": "0 0 #0000",
        "--shadow-card": "0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 20px -12px rgba(15, 23, 42, 0.18)",
        "--shadow-raised": "0 4px 6px -2px rgba(15, 23, 42, 0.05), 0 12px 24px -6px rgba(15, 23, 42, 0.10)",
        "--shadow-popover": "0 8px 16px -8px rgba(15, 23, 42, 0.12), 0 24px 48px -12px rgba(15, 23, 42, 0.18)",
        "--shadow-filled": "0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 20px -12px rgba(15, 23, 42, 0.18)",
        "--shadow-field": "0 0 #0000",
        "--control-lift": "0",
        "--page-pattern": "none",
        "--page-pattern-size": "0",
        "--color-canvas": "#000000",
        "--color-surface": "#000000",
        "--color-surface-muted": "#1a1a1a",
        "--color-surface-subtle": "#0a0a0a",
        "--color-surface-raised": "#111111",
        "--color-surface-inverse": "#ffffff",
        "--color-text": "#ffffff",
        "--color-text-muted": "#e5e7eb",
        "--color-text-muted-foreground": "#000000",
        "--color-text-subtle": "#d1d5db",
        "--color-text-inverse": "#000000",
        "--color-border": "#9ca3af",
        "--color-border-subtle": "#6b7280",
        "--color-border-strong": "#d1d5db",
        "--color-brand": "#6d28d9",
        "--color-brand-text": "#c4b5fd",
        "--color-brand-hover": "#5b21b6",
        "--color-brand-strong": "#4c1d95",
        "--color-brand-foreground": "#ffffff",
        "--color-brand-soft": "#2e1065",
        "--color-brand-soft-foreground": "#ffffff",
        "--color-brand-soft-border": "#a78bfa",
        "--color-ink": "#262626",
        "--color-ink-foreground": "#ffffff",
        "--color-teal": "#5eead4",
        "--color-teal-foreground": "#000000",
        "--color-teal-soft": "#042f2e",
        "--color-teal-soft-foreground": "#ccfbf1",
        "--color-violet": "#c4b5fd",
        "--color-violet-foreground": "#000000",
        "--color-violet-soft": "#2e1065",
        "--color-violet-soft-foreground": "#ede9fe",
        "--color-rose": "#fda4af",
        "--color-rose-foreground": "#000000",
        "--color-rose-soft": "#4c0519",
        "--color-rose-soft-foreground": "#ffe4e6",
        "--color-success": "#6ee7b7",
        "--color-success-foreground": "#000000",
        "--color-success-soft": "#022c22",
        "--color-success-soft-foreground": "#d1fae5",
        "--color-warning": "#fcd34d",
        "--color-warning-soft": "#451a03",
        "--color-warning-soft-foreground": "#fef3c7",
        "--color-danger": "#fca5a5",
        "--color-danger-foreground": "#000000",
        "--color-danger-soft": "#450a0a",
        "--color-danger-soft-foreground": "#fee2e2",
        "--color-info": "#93c5fd",
        "--color-info-soft": "#172554",
        "--color-info-soft-foreground": "#dbeafe",
        "--color-star": "#fcd34d",
        "--color-star-foreground": "#000000",
        "--color-overlay": "rgba(0, 0, 0, 0.75)",
        "--color-focus-ring": "#facc15",
        "--color-art-screen": "#0b1220",
        "--color-hero-foreground": "#ffffff",
        "--color-hero-muted-foreground": "#e5e7eb",
        "--color-hero-accent": "#c4b5fd",
        "--gradient-hero": "linear-gradient(105deg, #2e1065 0%, #000000 45%, #022c22 100%)",
        "--gradient-brand": "linear-gradient(120deg, #6d28d9 0%, #4c1d95 100%)",
        "--color-brand-hover-text": "var(--color-brand-text)",
        "--shadow-focus-select": "var(--shadow-focus)"
      }
    },
    "cssVars": {
      "--font-display": "var(--font-inter), system-ui, sans-serif",
      "--font-body": "var(--font-inter), system-ui, sans-serif",
      "--font-reading": "var(--font-lora), serif",
      "--font-sans": "var(--font-body)",
      "--font-serif": "var(--font-reading)",
      "--radius-chip": "8px",
      "--radius-control": "10px",
      "--radius-card": "16px",
      "--radius-panel": "20px",
      "--radius-nav": "10px",
      "--space-unit": "0.25rem",
      "--control-height": "36px",
      "--control-height-sm": "32px",
      "--control-height-lg": "44px",
      "--control-padding-x": "12px",
      "--control-icon-size": "16px",
      "--pad-card": "1rem",
      "--pad-card-lg": "1.5rem",
      "--pad-panel": "1.25rem",
      "--pad-page": "1.5rem",
      "--gap-stack": "0.75rem",
      "--gap-section": "1.5rem",
      "--weight-heading": "700",
      "--weight-strong": "600",
      "--weight-label": "500",
      "--border-width-control": "1px",
      "--color-border-control": "var(--color-border)",
      "--border-width-panel": "1px",
      "--color-border-panel": "var(--color-border)",
      "--color-border-control-filled": "initial",
      "--shadow-control": "0 0 #0000",
      "--shadow-control-hover": "0 0 #0000",
      "--shadow-control-active": "0 0 #0000",
      "--shadow-card": "0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 20px -12px rgba(15, 23, 42, 0.18)",
      "--shadow-raised": "0 4px 6px -2px rgba(15, 23, 42, 0.05), 0 12px 24px -6px rgba(15, 23, 42, 0.10)",
      "--shadow-popover": "0 8px 16px -8px rgba(15, 23, 42, 0.12), 0 24px 48px -12px rgba(15, 23, 42, 0.18)",
      "--shadow-filled": "0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 20px -12px rgba(15, 23, 42, 0.18)",
      "--shadow-field": "0 0 #0000",
      "--control-lift": "0",
      "--page-pattern": "none",
      "--page-pattern-size": "0",
      "--color-canvas": "#ffffff",
      "--color-surface": "#ffffff",
      "--color-surface-muted": "#f2f4f7",
      "--color-surface-subtle": "#f7f8fa",
      "--color-surface-raised": "#ffffff",
      "--color-surface-inverse": "#000000",
      "--color-text": "#000000",
      "--color-text-muted": "#1f2937",
      "--color-text-muted-foreground": "#ffffff",
      "--color-text-subtle": "#374151",
      "--color-text-inverse": "#ffffff",
      "--color-border": "#4b5563",
      "--color-border-subtle": "#6b7280",
      "--color-border-strong": "#1f2937",
      "--color-brand": "#5b21b6",
      "--color-brand-text": "#5b21b6",
      "--color-brand-hover": "#4c1d95",
      "--color-brand-strong": "#2e1065",
      "--color-brand-foreground": "#ffffff",
      "--color-brand-soft": "#ede9fe",
      "--color-brand-soft-foreground": "#4c1d95",
      "--color-brand-soft-border": "#5b21b6",
      "--color-ink": "#000000",
      "--color-ink-foreground": "#ffffff",
      "--color-teal": "#115e59",
      "--color-teal-foreground": "#ffffff",
      "--color-teal-soft": "#ecfdf5",
      "--color-teal-soft-foreground": "#064e3b",
      "--color-violet": "#5b21b6",
      "--color-violet-foreground": "#ffffff",
      "--color-violet-soft": "#ede9fe",
      "--color-violet-soft-foreground": "#4c1d95",
      "--color-rose": "#9f1239",
      "--color-rose-foreground": "#ffffff",
      "--color-rose-soft": "#fff1f2",
      "--color-rose-soft-foreground": "#881337",
      "--color-success": "#065f46",
      "--color-success-foreground": "#ffffff",
      "--color-success-soft": "#ecfdf5",
      "--color-success-soft-foreground": "#064e3b",
      "--color-warning": "#92400e",
      "--color-warning-soft": "#fffbeb",
      "--color-warning-soft-foreground": "#78350f",
      "--color-danger": "#991b1b",
      "--color-danger-foreground": "#ffffff",
      "--color-danger-soft": "#fef2f2",
      "--color-danger-soft-foreground": "#7f1d1d",
      "--color-info": "#1e40af",
      "--color-info-soft": "#eff6ff",
      "--color-info-soft-foreground": "#1e3a8a",
      "--color-star": "#92400e",
      "--color-star-foreground": "#ffffff",
      "--color-overlay": "rgba(0, 0, 0, 0.55)",
      "--color-focus-ring": "#5b21b6",
      "--color-art-screen": "#151e2e",
      "--color-hero-foreground": "#000000",
      "--color-hero-muted-foreground": "#1f2937",
      "--color-hero-accent": "#5b21b6",
      "--gradient-hero": "linear-gradient(105deg, #ede9fe 0%, #f5f3ff 45%, #ccfbf1 100%)",
      "--gradient-brand": "linear-gradient(120deg, #5b21b6 0%, #2e1065 100%)",
      "--color-brand-hover-text": "var(--color-brand-hover)",
      "--shadow-focus-select": "var(--shadow-focus)",
      "--background": "#ffffff",
      "--foreground": "#000000",
      "--card": "#ffffff",
      "--card-foreground": "#000000",
      "--popover": "#ffffff",
      "--popover-foreground": "#000000",
      "--primary": "#5b21b6",
      "--primary-foreground": "#ffffff",
      "--ink": "#000000",
      "--ink-foreground": "#ffffff",
      "--secondary": "#f7f8fa",
      "--secondary-foreground": "#000000",
      "--muted": "#f2f4f7",
      "--muted-foreground": "#1f2937",
      "--accent": "#ede9fe",
      "--accent-foreground": "#4c1d95",
      "--destructive": "#991b1b",
      "--destructive-foreground": "#ffffff",
      "--destructive-surface": "#fef2f2",
      "--destructive-soft-foreground": "#7f1d1d",
      "--border": "#4b5563",
      "--input": "#1f2937",
      "--ring": "#5b21b6",
      "--overlay": "rgba(0, 0, 0, 0.55)",
      "--violet": "#5b21b6",
      "--violet-foreground": "#4c1d95",
      "--violet-surface": "#ede9fe",
      "--rose": "#9f1239",
      "--rose-surface": "#fff1f2",
      "--teal": "#115e59",
      "--teal-surface": "#ecfdf5",
      "--accent-teal": "#115e59",
      "--accent-navy": "#000000",
      "--surface-tint": "#f7f8fa",
      "--surface-raised": "#ffffff",
      "--success": "#065f46",
      "--success-foreground": "#064e3b",
      "--success-surface": "#ecfdf5",
      "--warning": "#92400e",
      "--warning-foreground": "#78350f",
      "--warning-surface": "#fffbeb",
      "--star": "#92400e",
      "--flashcard": "#5b21b6",
      "--info": "#1e40af",
      "--info-foreground": "#1e3a8a",
      "--info-surface": "#eff6ff"
    }
  }
} as const satisfies Record<
  ThemeId,
  ThemeDefinition
>;

/** Raw built-in theme JSON per id (the runtime reads these). */
export const BUILTIN_THEME_SOURCES = {
  "pop": {
    "schemaVersion": 1,
    "id": "pop",
    "label": "Pop",
    "description": "Bold outlines, hard shadows and bright colours.",
    "roles": {
      "canvas": "#fdfdfd",
      "surface": "#ffffff",
      "surfaceMuted": "#eeeffa",
      "surfaceSubtle": "#fbf8ca",
      "surfaceRaised": "#ffffff",
      "surfaceInverse": "#060606",
      "text": "#060606",
      "textMuted": "#4d4d4d",
      "textMutedForeground": "#ffffff",
      "textSubtle": "#636363",
      "textInverse": "#ffffff",
      "border": "#cecece",
      "borderSubtle": "#dedede",
      "borderStrong": "#868686",
      "brand": "#feb4f7",
      "brandText": "#a3195b",
      "brandHover": "#e9a1e3",
      "brandStrong": "#d98cd2",
      "brandForeground": "#060606",
      "brandSoft": "#ffe5fc",
      "brandSoftForeground": "#a3195b",
      "brandSoftBorder": "#f0bfea",
      "ink": "#060606",
      "inkForeground": "#ffffff",
      "teal": "#008760",
      "tealForeground": "#ffffff",
      "tealSoft": "#9cf4ce",
      "tealSoftForeground": "#003f28",
      "violet": "#8248cc",
      "violetForeground": "#ffffff",
      "violetSoft": "#ece2ff",
      "violetSoftForeground": "#472077",
      "rose": "#dd3858",
      "roseForeground": "#ffffff",
      "roseSoft": "#ffe7e8",
      "roseSoftForeground": "#89002a",
      "success": "#037e48",
      "successForeground": "#ffffff",
      "successSoft": "#d5f9e0",
      "successSoftForeground": "#004c24",
      "warning": "#9a6600",
      "warningSoft": "#fff6c8",
      "warningSoftForeground": "#6d3800",
      "danger": "#ce262f",
      "dangerForeground": "#ffffff",
      "dangerSoft": "#ffe7e4",
      "dangerSoftForeground": "#900007",
      "info": "#206db0",
      "infoSoft": "#ddedff",
      "infoSoftForeground": "#004288",
      "star": "#c96a00",
      "starForeground": "#ffffff",
      "overlay": "rgba(18, 18, 18, 0.5)",
      "focusRing": "#060606",
      "artScreen": "#151e2e",
      "heroForeground": "#060606",
      "heroMutedForeground": "#1f1f1f",
      "heroAccent": "#4a044e"
    },
    "gradients": {
      "hero": {
        "angle": 135,
        "stops": [
          {
            "color": "#9c96f8",
            "at": 0
          },
          {
            "color": "#feb4f7",
            "at": 100
          }
        ]
      },
      "brand": {
        "angle": 120,
        "stops": [
          {
            "color": "#feb4f7",
            "at": 0
          },
          {
            "color": "#d98cd2",
            "at": 100
          }
        ]
      }
    },
    "dark": {
      "roles": {
        "canvas": "#16141a",
        "surface": "#201d26",
        "surfaceMuted": "#2a2632",
        "surfaceSubtle": "#252213",
        "surfaceRaised": "#2a2632",
        "surfaceInverse": "#f2f2f2",
        "text": "#f5f3f7",
        "textMuted": "#c9c4d0",
        "textMutedForeground": "#16141a",
        "textSubtle": "#a7a1b2",
        "textInverse": "#16141a",
        "border": "#3a3542",
        "borderSubtle": "#2e2a36",
        "borderStrong": "#5b5566",
        "brand": "#f5b3dc",
        "brandText": "#f7c6e4",
        "brandHover": "#eaa6d2",
        "brandStrong": "#d88bbd",
        "brandForeground": "#16141a",
        "brandSoft": "#3a1f2f",
        "brandSoftForeground": "#f7c6e4",
        "brandSoftBorder": "#6b2f4e",
        "ink": "#f2f2f2",
        "inkForeground": "#16141a",
        "teal": "#8fe8c4",
        "tealForeground": "#16141a",
        "tealSoft": "#163b30",
        "tealSoftForeground": "#b6f5dd",
        "violet": "#cdb8ff",
        "violetForeground": "#16141a",
        "violetSoft": "#2e2648",
        "violetSoftForeground": "#e4dbff",
        "rose": "#f7a8c4",
        "roseForeground": "#16141a",
        "roseSoft": "#4a1f30",
        "roseSoftForeground": "#ffd6e6",
        "success": "#6ee7b0",
        "successForeground": "#16141a",
        "successSoft": "#15382a",
        "successSoftForeground": "#c9f7dd",
        "warning": "#fde68a",
        "warningSoft": "#46361a",
        "warningSoftForeground": "#fef3c7",
        "danger": "#fca5a5",
        "dangerForeground": "#16141a",
        "dangerSoft": "#4a1f24",
        "dangerSoftForeground": "#ffd5d5",
        "info": "#93c5fd",
        "infoSoft": "#1d2f4d",
        "infoSoftForeground": "#dbeafe",
        "star": "#fde047",
        "starForeground": "#16141a",
        "overlay": "rgba(0, 0, 0, 0.7)",
        "focusRing": "#f2f2f2",
        "artScreen": "#0b1220",
        "heroForeground": "#f5f3f7",
        "heroMutedForeground": "#c9c4d0",
        "heroAccent": "#f7c6e4"
      },
      "gradients": {
        "hero": {
          "angle": 135,
          "stops": [
            {
              "color": "#2a1f3d",
              "at": 0
            },
            {
              "color": "#3d1f33",
              "at": 100
            }
          ]
        },
        "brand": {
          "angle": 120,
          "stops": [
            {
              "color": "#f5b3dc",
              "at": 0
            },
            {
              "color": "#d88bbd",
              "at": 100
            }
          ]
        }
      }
    },
    "fonts": {
      "display": "Lexend",
      "body": "Nunito",
      "reading": "Nunito"
    },
    "scale": {
      "control": {
        "height": 40,
        "heightSm": 36,
        "heightLg": 48,
        "paddingX": 16,
        "iconSize": 16
      },
      "pad": {
        "card": 20,
        "cardLg": 32,
        "panel": 24,
        "page": 20
      },
      "gap": {
        "stack": 16,
        "section": 20
      }
    },
    "shape": {
      "radius": {
        "chip": 4,
        "control": 8,
        "card": 12,
        "panel": 12,
        "nav": 32
      },
      "border": {
        "control": {
          "width": 2,
          "role": "ink",
          "filledRole": "ink"
        },
        "panel": {
          "width": 1,
          "role": "borderSubtle"
        }
      },
      "shadow": {
        "control": [
          {
            "x": 3,
            "y": 3,
            "blur": 0,
            "spread": 0,
            "role": "ink"
          }
        ],
        "controlHover": [
          {
            "x": 4,
            "y": 4,
            "blur": 0,
            "spread": 0,
            "role": "ink"
          }
        ],
        "controlActive": [
          {
            "x": 1,
            "y": 1,
            "blur": 0,
            "spread": 0,
            "role": "ink"
          }
        ],
        "field": [],
        "card": [],
        "raised": [
          {
            "x": 4,
            "y": 4,
            "blur": 0,
            "spread": 0,
            "role": "ink"
          }
        ],
        "filled": [
          {
            "x": 3,
            "y": 3,
            "blur": 0,
            "spread": 0,
            "role": "ink"
          }
        ],
        "popover": [
          {
            "x": 0,
            "y": 8,
            "blur": 24,
            "spread": 0,
            "role": "ink",
            "opacity": 0.14
          }
        ]
      },
      "controlLift": 1,
      "pagePattern": {
        "kind": "grid",
        "role": "tealSoft",
        "opacity": 0.21,
        "size": 100
      }
    }
  },
  "mytutor": {
    "schemaVersion": 1,
    "id": "mytutor",
    "label": "MyTutorOS",
    "description": "Clean light surfaces, violet brand and teal learning accents.",
    "roles": {
      "canvas": "#faf9ff",
      "surface": "#ffffff",
      "surfaceMuted": "#f1f5f9",
      "surfaceSubtle": "#f8fafc",
      "surfaceRaised": "#ffffff",
      "surfaceInverse": "#0f172a",
      "text": "#0f172a",
      "textMuted": "#475569",
      "textMutedForeground": "#ffffff",
      "textSubtle": "#5b6b82",
      "textInverse": "#ffffff",
      "border": "#e2e8f0",
      "borderSubtle": "#eef2f7",
      "borderStrong": "#cbd5e1",
      "brand": "#7c3aed",
      "brandText": "#7c3aed",
      "brandHover": "#6d28d9",
      "brandStrong": "#5b21b6",
      "brandForeground": "#ffffff",
      "brandSoft": "#f5f3ff",
      "brandSoftForeground": "#5b21b6",
      "brandSoftBorder": "#ddd6fe",
      "ink": "#1e293b",
      "inkForeground": "#ffffff",
      "teal": "#0f766e",
      "tealForeground": "#ffffff",
      "tealSoft": "#f0fdfa",
      "tealSoftForeground": "#115e59",
      "violet": "#7c3aed",
      "violetForeground": "#ffffff",
      "violetSoft": "#f5f3ff",
      "violetSoftForeground": "#5b21b6",
      "rose": "#be123c",
      "roseForeground": "#ffffff",
      "roseSoft": "#fff1f2",
      "roseSoftForeground": "#9f1239",
      "success": "#047857",
      "successForeground": "#ffffff",
      "successSoft": "#ecfdf5",
      "successSoftForeground": "#065f46",
      "warning": "#b45309",
      "warningSoft": "#fffbeb",
      "warningSoftForeground": "#92400e",
      "danger": "#b91c1c",
      "dangerForeground": "#ffffff",
      "dangerSoft": "#fef2f2",
      "dangerSoftForeground": "#991b1b",
      "info": "#2563eb",
      "infoSoft": "#eff6ff",
      "infoSoftForeground": "#1e40af",
      "star": "#d97706",
      "starForeground": "#ffffff",
      "overlay": "rgba(15, 23, 42, 0.45)",
      "focusRing": "#7c3aed",
      "artScreen": "#151e2e",
      "heroForeground": "#0f172a",
      "heroMutedForeground": "#475569",
      "heroAccent": "#7c3aed"
    },
    "gradients": {
      "hero": {
        "angle": 105,
        "stops": [
          {
            "color": "#ede9fe",
            "at": 0
          },
          {
            "color": "#f5f3ff",
            "at": 45
          },
          {
            "color": "#ccfbf1",
            "at": 100
          }
        ]
      },
      "brand": {
        "angle": 120,
        "stops": [
          {
            "color": "#7c3aed",
            "at": 0
          },
          {
            "color": "#6d28d9",
            "at": 55
          },
          {
            "color": "#4c1d95",
            "at": 100
          }
        ]
      }
    },
    "dark": {
      "roles": {
        "canvas": "#020617",
        "surface": "#0f172a",
        "surfaceMuted": "#1e293b",
        "surfaceSubtle": "#0b1222",
        "surfaceRaised": "#162033",
        "surfaceInverse": "#f1f5f9",
        "text": "#f8fafc",
        "textMuted": "#cbd5e1",
        "textMutedForeground": "#0f172a",
        "textSubtle": "#94a3b8",
        "textInverse": "#0f172a",
        "border": "#1e293b",
        "borderSubtle": "#172133",
        "borderStrong": "#475569",
        "brand": "#7c3aed",
        "brandText": "#c4b5fd",
        "brandHover": "#6d28d9",
        "brandStrong": "#5b21b6",
        "brandForeground": "#ffffff",
        "brandSoft": "#2e1065",
        "brandSoftForeground": "#ddd6fe",
        "brandSoftBorder": "#5b21b6",
        "ink": "#334155",
        "inkForeground": "#f8fafc",
        "teal": "#2dd4bf",
        "tealForeground": "#0f172a",
        "tealSoft": "#042f2e",
        "tealSoftForeground": "#99f6e4",
        "violet": "#a78bfa",
        "violetForeground": "#0f172a",
        "violetSoft": "#2e1065",
        "violetSoftForeground": "#ddd6fe",
        "rose": "#fb7185",
        "roseForeground": "#0f172a",
        "roseSoft": "#4c0519",
        "roseSoftForeground": "#fecdd3",
        "success": "#34d399",
        "successForeground": "#0f172a",
        "successSoft": "#022c22",
        "successSoftForeground": "#a7f3d0",
        "warning": "#fbbf24",
        "warningSoft": "#451a03",
        "warningSoftForeground": "#fde68a",
        "danger": "#f87171",
        "dangerForeground": "#0f172a",
        "dangerSoft": "#450a0a",
        "dangerSoftForeground": "#fecaca",
        "info": "#60a5fa",
        "infoSoft": "#172554",
        "infoSoftForeground": "#bfdbfe",
        "star": "#fbbf24",
        "starForeground": "#0f172a",
        "overlay": "rgba(2, 6, 23, 0.7)",
        "focusRing": "#a78bfa",
        "artScreen": "#0b1220",
        "heroForeground": "#f8fafc",
        "heroMutedForeground": "#cbd5e1",
        "heroAccent": "#c4b5fd"
      },
      "gradients": {
        "hero": {
          "angle": 105,
          "stops": [
            {
              "color": "#2e1065",
              "at": 0
            },
            {
              "color": "#1e1b4b",
              "at": 45
            },
            {
              "color": "#042f2e",
              "at": 100
            }
          ]
        },
        "brand": {
          "angle": 120,
          "stops": [
            {
              "color": "#6d28d9",
              "at": 0
            },
            {
              "color": "#5b21b6",
              "at": 55
            },
            {
              "color": "#2e1065",
              "at": 100
            }
          ]
        }
      }
    },
    "fonts": {
      "display": "Inter",
      "body": "Inter",
      "reading": "Lora"
    },
    "shape": {
      "radius": {
        "chip": 8,
        "control": 10,
        "card": 16,
        "panel": 20,
        "nav": 10
      },
      "border": {
        "control": {
          "width": 1,
          "role": "border"
        },
        "panel": {
          "width": 1,
          "role": "border"
        }
      },
      "shadow": {
        "control": [],
        "controlHover": [],
        "controlActive": [],
        "card": [
          {
            "x": 0,
            "y": 1,
            "blur": 2,
            "spread": 0,
            "color": "rgba(15, 23, 42, 0.06)"
          },
          {
            "x": 0,
            "y": 8,
            "blur": 20,
            "spread": -12,
            "color": "rgba(15, 23, 42, 0.18)"
          }
        ],
        "raised": [
          {
            "x": 0,
            "y": 4,
            "blur": 6,
            "spread": -2,
            "color": "rgba(15, 23, 42, 0.05)"
          },
          {
            "x": 0,
            "y": 12,
            "blur": 24,
            "spread": -6,
            "color": "rgba(15, 23, 42, 0.10)"
          }
        ],
        "filled": [
          {
            "x": 0,
            "y": 1,
            "blur": 2,
            "spread": 0,
            "color": "rgba(15, 23, 42, 0.06)"
          },
          {
            "x": 0,
            "y": 8,
            "blur": 20,
            "spread": -12,
            "color": "rgba(15, 23, 42, 0.18)"
          }
        ],
        "popover": [
          {
            "x": 0,
            "y": 8,
            "blur": 16,
            "spread": -8,
            "color": "rgba(15, 23, 42, 0.12)"
          },
          {
            "x": 0,
            "y": 24,
            "blur": 48,
            "spread": -12,
            "color": "rgba(15, 23, 42, 0.18)"
          }
        ]
      },
      "controlLift": 0,
      "pagePattern": {
        "kind": "none"
      }
    }
  },
  "friendly": {
    "schemaVersion": 1,
    "id": "friendly",
    "label": "Friendly",
    "description": "Soft indigo and cream with rounded corners and gentle shadows.",
    "roles": {
      "canvas": "#fdfaf4",
      "surface": "#ffffff",
      "surfaceMuted": "#eeeffa",
      "surfaceSubtle": "#eeeffa",
      "surfaceRaised": "#ffffff",
      "surfaceInverse": "#161929",
      "text": "#161929",
      "textMuted": "#5d6174",
      "textMutedForeground": "#ffffff",
      "textSubtle": "#6c7184",
      "textInverse": "#fcfcfc",
      "border": "#dcdde8",
      "borderSubtle": "#e2e4ef",
      "borderStrong": "#b9bcd1",
      "brand": "#555de3",
      "brandText": "#555de3",
      "brandHover": "#4446cb",
      "brandStrong": "#3738ac",
      "brandForeground": "#ffffff",
      "brandSoft": "#fddb7c",
      "brandSoftForeground": "#844100",
      "brandSoftBorder": "#e2c162",
      "ink": "#262c47",
      "inkForeground": "#fcfcfc",
      "teal": "#00857f",
      "tealForeground": "#ffffff",
      "tealSoft": "#dcf9f6",
      "tealSoftForeground": "#005551",
      "violet": "#8c4bc8",
      "violetForeground": "#ffffff",
      "violetSoft": "#f3eaff",
      "violetSoftForeground": "#5d258b",
      "rose": "#cc5cc5",
      "roseForeground": "#ffffff",
      "roseSoft": "#fbe8f8",
      "roseSoftForeground": "#83297e",
      "success": "#03804a",
      "successForeground": "#ffffff",
      "successSoft": "#defae6",
      "successSoftForeground": "#00572e",
      "warning": "#a26000",
      "warningSoft": "#fff4d0",
      "warningSoftForeground": "#733d00",
      "danger": "#d1272f",
      "dangerForeground": "#ffffff",
      "dangerSoft": "#ffebe8",
      "dangerSoftForeground": "#a20519",
      "info": "#2170b4",
      "infoSoft": "#e0f1ff",
      "infoSoftForeground": "#004e95",
      "star": "#c96a00",
      "starForeground": "#ffffff",
      "overlay": "rgba(30, 27, 75, 0.45)",
      "focusRing": "#555de3",
      "artScreen": "#151e2e",
      "heroForeground": "#ffffff",
      "heroMutedForeground": "#fafaff",
      "heroAccent": "#fef3c7"
    },
    "gradients": {
      "hero": {
        "angle": 135,
        "stops": [
          {
            "color": "#555de3",
            "at": 0
          },
          {
            "color": "#cc5cc5",
            "at": 100
          }
        ]
      },
      "brand": {
        "angle": 120,
        "stops": [
          {
            "color": "#555de3",
            "at": 0
          },
          {
            "color": "#3738ac",
            "at": 100
          }
        ]
      }
    },
    "dark": {
      "roles": {
        "canvas": "#14122b",
        "surface": "#1d1a3a",
        "surfaceMuted": "#2a2650",
        "surfaceSubtle": "#231f45",
        "surfaceRaised": "#26234a",
        "surfaceInverse": "#f4f1ff",
        "text": "#f4f1ff",
        "textMuted": "#c9c4ea",
        "textMutedForeground": "#14122b",
        "textSubtle": "#a9a3d6",
        "textInverse": "#14122b",
        "border": "#3a3566",
        "borderSubtle": "#2e2a55",
        "borderStrong": "#5b5490",
        "brand": "#5b52e0",
        "brandText": "#c4bfff",
        "brandHover": "#8a84ff",
        "brandStrong": "#5b52d6",
        "brandForeground": "#ffffff",
        "brandSoft": "#2e2a66",
        "brandSoftForeground": "#e0dcff",
        "brandSoftBorder": "#4a4590",
        "ink": "#4b4590",
        "inkForeground": "#ffffff",
        "teal": "#5eead4",
        "tealForeground": "#14122b",
        "tealSoft": "#123c3a",
        "tealSoftForeground": "#b8f5ea",
        "violet": "#b9a6ff",
        "violetForeground": "#14122b",
        "violetSoft": "#332a5c",
        "violetSoftForeground": "#e4dcff",
        "rose": "#ff9ec0",
        "roseForeground": "#14122b",
        "roseSoft": "#4a1f35",
        "roseSoftForeground": "#ffd6e6",
        "success": "#6ee7a8",
        "successForeground": "#14122b",
        "successSoft": "#15382c",
        "successSoftForeground": "#c9f7dd",
        "warning": "#ffd166",
        "warningSoft": "#46361a",
        "warningSoftForeground": "#ffe9b0",
        "danger": "#ff8a8a",
        "dangerForeground": "#14122b",
        "dangerSoft": "#4a1f24",
        "dangerSoftForeground": "#ffd5d5",
        "info": "#8fc3ff",
        "infoSoft": "#1d2f4d",
        "infoSoftForeground": "#d4e8ff",
        "star": "#ffd166",
        "starForeground": "#14122b",
        "overlay": "rgba(8, 6, 25, 0.7)",
        "focusRing": "#a9a2ff",
        "artScreen": "#0b1220",
        "heroForeground": "#f4f1ff",
        "heroMutedForeground": "#c9c4ea",
        "heroAccent": "#c4bfff"
      },
      "gradients": {
        "hero": {
          "angle": 135,
          "stops": [
            {
              "color": "#3b2f7a",
              "at": 0
            },
            {
              "color": "#5a2c5e",
              "at": 100
            }
          ]
        },
        "brand": {
          "angle": 120,
          "stops": [
            {
              "color": "#5b52e0",
              "at": 0
            },
            {
              "color": "#4b43c9",
              "at": 100
            }
          ]
        }
      }
    },
    "fonts": {
      "display": "Bricolage Grotesque",
      "body": "Nunito Sans",
      "reading": "Nunito Sans"
    },
    "scale": {
      "control": {
        "height": 40,
        "heightSm": 36,
        "heightLg": 48,
        "paddingX": 16,
        "iconSize": 16
      },
      "pad": {
        "card": 20,
        "cardLg": 32,
        "panel": 24,
        "page": 20
      },
      "gap": {
        "stack": 16,
        "section": 20
      }
    },
    "shape": {
      "radius": {
        "chip": 8,
        "control": 16,
        "card": 20,
        "panel": 20,
        "nav": 32
      },
      "border": {
        "control": {
          "width": 1,
          "role": "border"
        },
        "panel": {
          "width": 1,
          "role": "borderSubtle"
        }
      },
      "shadow": {
        "control": [
          {
            "x": 0,
            "y": 1,
            "blur": 2,
            "spread": 0,
            "role": "ink",
            "opacity": 0.1
          }
        ],
        "controlHover": [
          {
            "x": 0,
            "y": 4,
            "blur": 12,
            "spread": 0,
            "role": "brand",
            "opacity": 0.18
          }
        ],
        "controlActive": [
          {
            "x": 0,
            "y": 1,
            "blur": 2,
            "spread": 0,
            "role": "ink",
            "opacity": 0.1
          }
        ],
        "card": [],
        "raised": [
          {
            "x": 0,
            "y": 4,
            "blur": 12,
            "spread": 0,
            "role": "ink",
            "opacity": 0.08
          }
        ],
        "filled": [],
        "popover": [
          {
            "x": 0,
            "y": 8,
            "blur": 24,
            "spread": 0,
            "role": "ink",
            "opacity": 0.14
          }
        ]
      },
      "controlLift": 0,
      "pagePattern": {
        "kind": "none"
      }
    }
  },
  "mytutor-contrast": {
    "schemaVersion": 1,
    "id": "mytutor-contrast",
    "label": "High contrast",
    "description": "Maximum contrast for low-vision learners.",
    "roles": {
      "canvas": "#ffffff",
      "surface": "#ffffff",
      "surfaceMuted": "#f2f4f7",
      "surfaceSubtle": "#f7f8fa",
      "surfaceRaised": "#ffffff",
      "surfaceInverse": "#000000",
      "text": "#000000",
      "textMuted": "#1f2937",
      "textMutedForeground": "#ffffff",
      "textSubtle": "#374151",
      "textInverse": "#ffffff",
      "border": "#4b5563",
      "borderSubtle": "#6b7280",
      "borderStrong": "#1f2937",
      "brand": "#5b21b6",
      "brandText": "#5b21b6",
      "brandHover": "#4c1d95",
      "brandStrong": "#2e1065",
      "brandForeground": "#ffffff",
      "brandSoft": "#ede9fe",
      "brandSoftForeground": "#4c1d95",
      "brandSoftBorder": "#5b21b6",
      "ink": "#000000",
      "inkForeground": "#ffffff",
      "teal": "#115e59",
      "tealForeground": "#ffffff",
      "tealSoft": "#ecfdf5",
      "tealSoftForeground": "#064e3b",
      "violet": "#5b21b6",
      "violetForeground": "#ffffff",
      "violetSoft": "#ede9fe",
      "violetSoftForeground": "#4c1d95",
      "rose": "#9f1239",
      "roseForeground": "#ffffff",
      "roseSoft": "#fff1f2",
      "roseSoftForeground": "#881337",
      "success": "#065f46",
      "successForeground": "#ffffff",
      "successSoft": "#ecfdf5",
      "successSoftForeground": "#064e3b",
      "warning": "#92400e",
      "warningSoft": "#fffbeb",
      "warningSoftForeground": "#78350f",
      "danger": "#991b1b",
      "dangerForeground": "#ffffff",
      "dangerSoft": "#fef2f2",
      "dangerSoftForeground": "#7f1d1d",
      "info": "#1e40af",
      "infoSoft": "#eff6ff",
      "infoSoftForeground": "#1e3a8a",
      "star": "#92400e",
      "starForeground": "#ffffff",
      "overlay": "rgba(0, 0, 0, 0.55)",
      "focusRing": "#5b21b6",
      "artScreen": "#151e2e",
      "heroForeground": "#000000",
      "heroMutedForeground": "#1f2937",
      "heroAccent": "#5b21b6"
    },
    "gradients": {
      "hero": {
        "angle": 105,
        "stops": [
          {
            "color": "#ede9fe",
            "at": 0
          },
          {
            "color": "#f5f3ff",
            "at": 45
          },
          {
            "color": "#ccfbf1",
            "at": 100
          }
        ]
      },
      "brand": {
        "angle": 120,
        "stops": [
          {
            "color": "#5b21b6",
            "at": 0
          },
          {
            "color": "#2e1065",
            "at": 100
          }
        ]
      }
    },
    "dark": {
      "roles": {
        "canvas": "#000000",
        "surface": "#000000",
        "surfaceMuted": "#1a1a1a",
        "surfaceSubtle": "#0a0a0a",
        "surfaceRaised": "#111111",
        "surfaceInverse": "#ffffff",
        "text": "#ffffff",
        "textMuted": "#e5e7eb",
        "textMutedForeground": "#000000",
        "textSubtle": "#d1d5db",
        "textInverse": "#000000",
        "border": "#9ca3af",
        "borderSubtle": "#6b7280",
        "borderStrong": "#d1d5db",
        "brand": "#6d28d9",
        "brandText": "#c4b5fd",
        "brandHover": "#5b21b6",
        "brandStrong": "#4c1d95",
        "brandForeground": "#ffffff",
        "brandSoft": "#2e1065",
        "brandSoftForeground": "#ffffff",
        "brandSoftBorder": "#a78bfa",
        "ink": "#262626",
        "inkForeground": "#ffffff",
        "teal": "#5eead4",
        "tealForeground": "#000000",
        "tealSoft": "#042f2e",
        "tealSoftForeground": "#ccfbf1",
        "violet": "#c4b5fd",
        "violetForeground": "#000000",
        "violetSoft": "#2e1065",
        "violetSoftForeground": "#ede9fe",
        "rose": "#fda4af",
        "roseForeground": "#000000",
        "roseSoft": "#4c0519",
        "roseSoftForeground": "#ffe4e6",
        "success": "#6ee7b7",
        "successForeground": "#000000",
        "successSoft": "#022c22",
        "successSoftForeground": "#d1fae5",
        "warning": "#fcd34d",
        "warningSoft": "#451a03",
        "warningSoftForeground": "#fef3c7",
        "danger": "#fca5a5",
        "dangerForeground": "#000000",
        "dangerSoft": "#450a0a",
        "dangerSoftForeground": "#fee2e2",
        "info": "#93c5fd",
        "infoSoft": "#172554",
        "infoSoftForeground": "#dbeafe",
        "star": "#fcd34d",
        "starForeground": "#000000",
        "overlay": "rgba(0, 0, 0, 0.75)",
        "focusRing": "#facc15",
        "artScreen": "#0b1220",
        "heroForeground": "#ffffff",
        "heroMutedForeground": "#e5e7eb",
        "heroAccent": "#c4b5fd"
      },
      "gradients": {
        "hero": {
          "angle": 105,
          "stops": [
            {
              "color": "#2e1065",
              "at": 0
            },
            {
              "color": "#000000",
              "at": 45
            },
            {
              "color": "#022c22",
              "at": 100
            }
          ]
        },
        "brand": {
          "angle": 120,
          "stops": [
            {
              "color": "#6d28d9",
              "at": 0
            },
            {
              "color": "#4c1d95",
              "at": 100
            }
          ]
        }
      }
    },
    "fonts": {
      "display": "Inter",
      "body": "Inter",
      "reading": "Lora"
    },
    "shape": {
      "radius": {
        "chip": 8,
        "control": 10,
        "card": 16,
        "panel": 20,
        "nav": 10
      },
      "border": {
        "control": {
          "width": 1,
          "role": "border"
        },
        "panel": {
          "width": 1,
          "role": "border"
        }
      },
      "shadow": {
        "control": [],
        "controlHover": [],
        "controlActive": [],
        "card": [
          {
            "x": 0,
            "y": 1,
            "blur": 2,
            "spread": 0,
            "color": "rgba(15, 23, 42, 0.06)"
          },
          {
            "x": 0,
            "y": 8,
            "blur": 20,
            "spread": -12,
            "color": "rgba(15, 23, 42, 0.18)"
          }
        ],
        "raised": [
          {
            "x": 0,
            "y": 4,
            "blur": 6,
            "spread": -2,
            "color": "rgba(15, 23, 42, 0.05)"
          },
          {
            "x": 0,
            "y": 12,
            "blur": 24,
            "spread": -6,
            "color": "rgba(15, 23, 42, 0.10)"
          }
        ],
        "filled": [
          {
            "x": 0,
            "y": 1,
            "blur": 2,
            "spread": 0,
            "color": "rgba(15, 23, 42, 0.06)"
          },
          {
            "x": 0,
            "y": 8,
            "blur": 20,
            "spread": -12,
            "color": "rgba(15, 23, 42, 0.18)"
          }
        ],
        "popover": [
          {
            "x": 0,
            "y": 8,
            "blur": 16,
            "spread": -8,
            "color": "rgba(15, 23, 42, 0.12)"
          },
          {
            "x": 0,
            "y": 24,
            "blur": 48,
            "spread": -12,
            "color": "rgba(15, 23, 42, 0.18)"
          }
        ]
      },
      "controlLift": 0,
      "pagePattern": {
        "kind": "none"
      }
    }
  }
} as const;

/** Default theme roles, keyed by semantic name. */
export const ROLES = THEMES[DEFAULT_THEME_ID].roles;

/** Default theme values, keyed by CSS custom property (roles, shape and legacy aliases). */
export const MYTUTOR_TOKENS = THEMES.mytutor.cssVars;
export type MytutorTokenName = keyof typeof MYTUTOR_TOKENS;

/** Theme-independent scale and layout contract. */
export const SHARED_TOKENS = {
  "typography": {
    "fontFamily": {
      "sans": "var(--font-sans)",
      "serif": "var(--font-serif)",
      "mono": "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace"
    },
    "fontSize": {
      "micro": [
        "11px",
        "14px",
        "0.01em"
      ],
      "caption": [
        "12px",
        "16px",
        "0"
      ],
      "xs": [
        "12px",
        "16px",
        "0"
      ],
      "compact": [
        "13px",
        "18px",
        "0"
      ],
      "sm": [
        "14px",
        "20px",
        "0"
      ],
      "base": [
        "16px",
        "24px",
        "0"
      ],
      "lg": [
        "18px",
        "28px",
        "-0.01em"
      ],
      "xl": [
        "20px",
        "28px",
        "-0.01em"
      ],
      "2xl": [
        "24px",
        "32px",
        "-0.015em"
      ],
      "3xl": [
        "30px",
        "36px",
        "-0.02em"
      ],
      "4xl": [
        "36px",
        "42px",
        "-0.025em"
      ],
      "5xl": [
        "48px",
        "52px",
        "-0.03em"
      ]
    },
    "fontWeight": {
      "regular": "400",
      "medium": "500",
      "semibold": "600",
      "bold": "700",
      "extrabold": "800"
    }
  },
  "radii": {
    "micro": "2px",
    "xs": "6px",
    "sm": "8px",
    "md": "10px",
    "lg": "12px",
    "xl": "16px",
    "2xl": "20px",
    "full": "999px"
  },
  "shadows": {
    "none": "0 0 #0000",
    "focus": "0 0 0 3px color-mix(in srgb, var(--color-focus-ring) 28%, transparent)"
  },
  "motion": {
    "fast": "120ms",
    "base": "180ms",
    "slow": "240ms",
    "slower": "320ms",
    "ease": "cubic-bezier(0.2, 0, 0, 1)",
    "ease-out": "cubic-bezier(0.16, 1, 0.3, 1)"
  },
  "layout": {
    "topbarHeight": "64px",
    "subnavHeight": "44px",
    "subnavHeightMobile": "56px",
    "sidebarWidth": "240px",
    "railWidth": "320px",
    "gutter": "24px",
    "contentMax": "1440px",
    "contentNarrow": "1100px",
    "marketFiltersWidth": "220px",
    "marketRailWidth": "300px",
    "studioOutlineWidth": "260px",
    "studioCanvasWidth": "760px",
    "studioInspectorWidth": "320px",
    "settingsNavWidth": "240px",
    "controlHeight": "36px",
    "controlHeightSm": "32px",
    "controlHeightLg": "44px",
    "iconButton": "36px",
    "navItemHeight": "40px",
    "coverRatio": "16 / 9"
  },
  "dimensions": {
    "contentFeature": "1180px",
    "reading": "760px",
    "settingsList": "272px",
    "settingsNavExpanded": "248px",
    "settingsTour": "340px",
    "panel": "420px",
    "panelTall": "620px",
    "panelViewportOffset": "170px",
    "modalSm": "400px",
    "modalMd": "500px",
    "modalLg": "600px",
    "modalXl": "800px",
    "fieldNarrow": "260px",
    "field": "320px",
    "fieldWide": "360px",
    "fieldVw": "48vw",
    "fieldVwTight": "40vw",
    "select": "200px",
    "selectWide": "220px",
    "taskModel": "16rem",
    "settingsTextarea": "96px",
    "popover": "248px",
    "settingsScroll": "24rem",
    "settingsScrollXl": "calc(100dvh - 15rem)",
    "settingsEmpty": "18rem",
    "providerCard": "22rem",
    "providerList": "min(28rem, 50dvh)",
    "course": "160px",
    "courseCard": "18rem",
    "carousel": "220px",
    "carouselMd": "240px",
    "lessonSwitcher": "220px",
    "lessonSwitcherWide": "320px",
    "tutorAnchor": "190px",
    "search": "min(22rem, 40vw)",
    "studioHeader": "42vw",
    "studioHeaderMd": "26rem",
    "blockTile": "72px",
    "blockDrawer": "min(360px, 92%)",
    "dialogHeight": "90vh",
    "dialogCapHeight": "min(90vh, 52rem)",
    "adminDialogHeight": "85vh",
    "tutorViewport": "calc(100dvh - 4rem)",
    "agentHomeViewport": "calc(100dvh - var(--layout-chrome-height) - 2rem)",
    "settingsLoading": "60vh",
    "settingsSidebar": "70dvh",
    "capabilityGate": "50vh",
    "tutorDrawer": "min(420px, 100vw)",
    "notificationDrawer": "min(380px, 100vw)",
    "activityDrawer": "min(720px, 100vw)",
    "activityDetail": "320px",
    "usageTable": "720px",
    "usageColumn": "220px",
    "thumbnail": "112px",
    "composerSkeleton": "5.5rem"
  },
  "micro": {
    "iconIndent": "24px",
    "iconIndentTight": "23px",
    "handleOffset": "5px",
    "leadingControl": "18px",
    "leadingMicro": "11px",
    "blurSubtle": "1px",
    "blurSoft": "2px",
    "decorativeRingWidth": "28px",
    "pageInset": "2rem",
    "pageInsetSm": "3rem"
  },
  "sizes": {
    "icon": {
      "2xs": "14px",
      "xs": "16px",
      "sm": "20px",
      "md": "24px",
      "lg": "28px"
    },
    "avatar": {
      "xs": "24px",
      "sm": "28px",
      "md": "32px",
      "lg": "36px",
      "xl": "40px",
      "2xl": "44px",
      "3xl": "48px",
      "4xl": "56px"
    },
    "switch": {
      "track": "32px",
      "trackHeight": "18px",
      "knob": "12px",
      "on": "16px",
      "off": "2px",
      "smTrack": "36px",
      "smTrackHeight": "20px",
      "smKnob": "16px",
      "smOn": "16px",
      "smOff": "2px"
    },
    "heatmap": {
      "cell": "11px",
      "legend": "10px",
      "gap": "3px"
    }
  },
  "breakpoints": {
    "sm": "640px",
    "md": "768px",
    "lg": "1024px",
    "xl": "1280px",
    "market": "1400px",
    "2xl": "1440px",
    "3xl": "1536px"
  },
  "zIndex": {
    "base": "0",
    "sticky": "10",
    "header": "20",
    "drawer": "30",
    "modal": "40",
    "toast": "50",
    "dialog": "100"
  }
} as const;

/** Layout landmarks asserted by the fidelity tests. */
export const LAYOUT = {
  "topbarHeight": "64px",
  "subnavHeight": "44px",
  "subnavHeightMobile": "56px",
  "sidebarWidth": "240px",
  "railWidth": "320px",
  "gutter": "24px",
  "contentMax": "1440px",
  "contentNarrow": "1100px",
  "marketFiltersWidth": "220px",
  "marketRailWidth": "300px",
  "studioOutlineWidth": "260px",
  "studioCanvasWidth": "760px",
  "studioInspectorWidth": "320px",
  "settingsNavWidth": "240px",
  "controlHeight": "36px",
  "controlHeightSm": "32px",
  "controlHeightLg": "44px",
  "iconButton": "36px",
  "navItemHeight": "40px",
  "coverRatio": "16 / 9"
} as const;
