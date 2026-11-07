/* eslint-disable */
/**
 * GENERATED FILE - do not edit by hand.
 * Source: shared/design/source/*.mjs and shared/design/themes/*.theme.json
 * Regenerate: npm run tokens:build
 */
/** Every selectable theme, in picker order. */
export const THEME_IDS = ["mytutor","mytutor-contrast"] as const;
export type ThemeId = (typeof THEME_IDS)[number];

export const DEFAULT_THEME_ID = "mytutor" as const;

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
  "tealSoft": "--color-teal-soft",
  "tealSoftForeground": "--color-teal-soft-foreground",
  "violet": "--color-violet",
  "violetSoft": "--color-violet-soft",
  "violetSoftForeground": "--color-violet-soft-foreground",
  "rose": "--color-rose",
  "roseSoft": "--color-rose-soft",
  "roseSoftForeground": "--color-rose-soft-foreground",
  "success": "--color-success",
  "successSoft": "--color-success-soft",
  "successSoftForeground": "--color-success-soft-foreground",
  "warning": "--color-warning",
  "warningSoft": "--color-warning-soft",
  "warningSoftForeground": "--color-warning-soft-foreground",
  "danger": "--color-danger",
  "dangerSoft": "--color-danger-soft",
  "dangerSoftForeground": "--color-danger-soft-foreground",
  "info": "--color-info",
  "infoSoft": "--color-info-soft",
  "infoSoftForeground": "--color-info-soft-foreground",
  "star": "--color-star",
  "overlay": "--color-overlay",
  "focusRing": "--color-focus-ring"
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

export type ThemeShape = {
  readonly radius: { readonly chip: number; readonly control: number; readonly card: number; readonly panel: number };
  readonly border: {
    readonly control: { readonly width: number; readonly role: string };
    readonly panel: { readonly width: number; readonly role: string };
  };
  readonly shadow: {
    readonly control: readonly ShadowLayer[];
    readonly controlHover: readonly ShadowLayer[];
    readonly controlActive: readonly ShadowLayer[];
    readonly card: readonly ShadowLayer[];
    readonly raised: readonly ShadowLayer[];
    readonly popover: readonly ShadowLayer[];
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

export const THEMES = {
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
      "tealSoft": "#f0fdfa",
      "tealSoftForeground": "#115e59",
      "violet": "#7c3aed",
      "violetSoft": "#f5f3ff",
      "violetSoftForeground": "#5b21b6",
      "rose": "#be123c",
      "roseSoft": "#fff1f2",
      "roseSoftForeground": "#9f1239",
      "success": "#047857",
      "successSoft": "#ecfdf5",
      "successSoftForeground": "#065f46",
      "warning": "#b45309",
      "warningSoft": "#fffbeb",
      "warningSoftForeground": "#92400e",
      "danger": "#b91c1c",
      "dangerSoft": "#fef2f2",
      "dangerSoftForeground": "#991b1b",
      "info": "#2563eb",
      "infoSoft": "#eff6ff",
      "infoSoftForeground": "#1e40af",
      "star": "#d97706",
      "overlay": "rgba(15, 23, 42, 0.45)",
      "focusRing": "#7c3aed"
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
        "panel": 20
      },
      "border": {
        "control": {
          "width": 1,
          "role": "borderStrong"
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
        "canvas": "#020617",
        "surface": "#0f172a",
        "surfaceMuted": "#1e293b",
        "surfaceSubtle": "#0b1222",
        "surfaceRaised": "#162033",
        "surfaceInverse": "#f1f5f9",
        "text": "#f8fafc",
        "textMuted": "#cbd5e1",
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
        "tealSoft": "#042f2e",
        "tealSoftForeground": "#99f6e4",
        "violet": "#a78bfa",
        "violetSoft": "#2e1065",
        "violetSoftForeground": "#ddd6fe",
        "rose": "#fb7185",
        "roseSoft": "#4c0519",
        "roseSoftForeground": "#fecdd3",
        "success": "#34d399",
        "successSoft": "#022c22",
        "successSoftForeground": "#a7f3d0",
        "warning": "#fbbf24",
        "warningSoft": "#451a03",
        "warningSoftForeground": "#fde68a",
        "danger": "#f87171",
        "dangerSoft": "#450a0a",
        "dangerSoftForeground": "#fecaca",
        "info": "#60a5fa",
        "infoSoft": "#172554",
        "infoSoftForeground": "#bfdbfe",
        "star": "#fbbf24",
        "overlay": "rgba(2, 6, 23, 0.7)",
        "focusRing": "#a78bfa"
      },
      "cssVars": {
        "--color-canvas": "#020617",
        "--color-surface": "#0f172a",
        "--color-surface-muted": "#1e293b",
        "--color-surface-subtle": "#0b1222",
        "--color-surface-raised": "#162033",
        "--color-surface-inverse": "#f1f5f9",
        "--color-text": "#f8fafc",
        "--color-text-muted": "#cbd5e1",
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
        "--color-teal-soft": "#042f2e",
        "--color-teal-soft-foreground": "#99f6e4",
        "--color-violet": "#a78bfa",
        "--color-violet-soft": "#2e1065",
        "--color-violet-soft-foreground": "#ddd6fe",
        "--color-rose": "#fb7185",
        "--color-rose-soft": "#4c0519",
        "--color-rose-soft-foreground": "#fecdd3",
        "--color-success": "#34d399",
        "--color-success-soft": "#022c22",
        "--color-success-soft-foreground": "#a7f3d0",
        "--color-warning": "#fbbf24",
        "--color-warning-soft": "#451a03",
        "--color-warning-soft-foreground": "#fde68a",
        "--color-danger": "#f87171",
        "--color-danger-soft": "#450a0a",
        "--color-danger-soft-foreground": "#fecaca",
        "--color-info": "#60a5fa",
        "--color-info-soft": "#172554",
        "--color-info-soft-foreground": "#bfdbfe",
        "--color-star": "#fbbf24",
        "--color-overlay": "rgba(2, 6, 23, 0.7)",
        "--color-focus-ring": "#a78bfa",
        "--gradient-hero": "linear-gradient(105deg, #2e1065 0%, #1e1b4b 45%, #042f2e 100%)",
        "--gradient-brand": "linear-gradient(120deg, #6d28d9 0%, #5b21b6 55%, #2e1065 100%)"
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
      "--border-width-control": "1px",
      "--color-border-control": "var(--color-border-strong)",
      "--border-width-panel": "1px",
      "--color-border-panel": "var(--color-border)",
      "--shadow-control": "none",
      "--shadow-control-hover": "none",
      "--shadow-control-active": "none",
      "--shadow-card": "0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 20px -12px rgba(15, 23, 42, 0.18)",
      "--shadow-raised": "0 4px 6px -2px rgba(15, 23, 42, 0.05), 0 12px 24px -6px rgba(15, 23, 42, 0.10)",
      "--shadow-popover": "0 8px 16px -8px rgba(15, 23, 42, 0.12), 0 24px 48px -12px rgba(15, 23, 42, 0.18)",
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
      "--color-teal-soft": "#f0fdfa",
      "--color-teal-soft-foreground": "#115e59",
      "--color-violet": "#7c3aed",
      "--color-violet-soft": "#f5f3ff",
      "--color-violet-soft-foreground": "#5b21b6",
      "--color-rose": "#be123c",
      "--color-rose-soft": "#fff1f2",
      "--color-rose-soft-foreground": "#9f1239",
      "--color-success": "#047857",
      "--color-success-soft": "#ecfdf5",
      "--color-success-soft-foreground": "#065f46",
      "--color-warning": "#b45309",
      "--color-warning-soft": "#fffbeb",
      "--color-warning-soft-foreground": "#92400e",
      "--color-danger": "#b91c1c",
      "--color-danger-soft": "#fef2f2",
      "--color-danger-soft-foreground": "#991b1b",
      "--color-info": "#2563eb",
      "--color-info-soft": "#eff6ff",
      "--color-info-soft-foreground": "#1e40af",
      "--color-star": "#d97706",
      "--color-overlay": "rgba(15, 23, 42, 0.45)",
      "--color-focus-ring": "#7c3aed",
      "--gradient-hero": "linear-gradient(105deg, #ede9fe 0%, #f5f3ff 45%, #ccfbf1 100%)",
      "--gradient-brand": "linear-gradient(120deg, #7c3aed 0%, #6d28d9 55%, #4c1d95 100%)",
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
      "tealSoft": "#ecfdf5",
      "tealSoftForeground": "#064e3b",
      "violet": "#5b21b6",
      "violetSoft": "#ede9fe",
      "violetSoftForeground": "#4c1d95",
      "rose": "#9f1239",
      "roseSoft": "#fff1f2",
      "roseSoftForeground": "#881337",
      "success": "#065f46",
      "successSoft": "#ecfdf5",
      "successSoftForeground": "#064e3b",
      "warning": "#92400e",
      "warningSoft": "#fffbeb",
      "warningSoftForeground": "#78350f",
      "danger": "#991b1b",
      "dangerSoft": "#fef2f2",
      "dangerSoftForeground": "#7f1d1d",
      "info": "#1e40af",
      "infoSoft": "#eff6ff",
      "infoSoftForeground": "#1e3a8a",
      "star": "#92400e",
      "overlay": "rgba(0, 0, 0, 0.55)",
      "focusRing": "#5b21b6"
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
        "panel": 20
      },
      "border": {
        "control": {
          "width": 1,
          "role": "borderStrong"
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
        "canvas": "#000000",
        "surface": "#000000",
        "surfaceMuted": "#1a1a1a",
        "surfaceSubtle": "#0a0a0a",
        "surfaceRaised": "#111111",
        "surfaceInverse": "#ffffff",
        "text": "#ffffff",
        "textMuted": "#e5e7eb",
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
        "tealSoft": "#042f2e",
        "tealSoftForeground": "#ccfbf1",
        "violet": "#c4b5fd",
        "violetSoft": "#2e1065",
        "violetSoftForeground": "#ede9fe",
        "rose": "#fda4af",
        "roseSoft": "#4c0519",
        "roseSoftForeground": "#ffe4e6",
        "success": "#6ee7b7",
        "successSoft": "#022c22",
        "successSoftForeground": "#d1fae5",
        "warning": "#fcd34d",
        "warningSoft": "#451a03",
        "warningSoftForeground": "#fef3c7",
        "danger": "#fca5a5",
        "dangerSoft": "#450a0a",
        "dangerSoftForeground": "#fee2e2",
        "info": "#93c5fd",
        "infoSoft": "#172554",
        "infoSoftForeground": "#dbeafe",
        "star": "#fcd34d",
        "overlay": "rgba(0, 0, 0, 0.75)",
        "focusRing": "#facc15"
      },
      "cssVars": {
        "--color-canvas": "#000000",
        "--color-surface": "#000000",
        "--color-surface-muted": "#1a1a1a",
        "--color-surface-subtle": "#0a0a0a",
        "--color-surface-raised": "#111111",
        "--color-surface-inverse": "#ffffff",
        "--color-text": "#ffffff",
        "--color-text-muted": "#e5e7eb",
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
        "--color-teal-soft": "#042f2e",
        "--color-teal-soft-foreground": "#ccfbf1",
        "--color-violet": "#c4b5fd",
        "--color-violet-soft": "#2e1065",
        "--color-violet-soft-foreground": "#ede9fe",
        "--color-rose": "#fda4af",
        "--color-rose-soft": "#4c0519",
        "--color-rose-soft-foreground": "#ffe4e6",
        "--color-success": "#6ee7b7",
        "--color-success-soft": "#022c22",
        "--color-success-soft-foreground": "#d1fae5",
        "--color-warning": "#fcd34d",
        "--color-warning-soft": "#451a03",
        "--color-warning-soft-foreground": "#fef3c7",
        "--color-danger": "#fca5a5",
        "--color-danger-soft": "#450a0a",
        "--color-danger-soft-foreground": "#fee2e2",
        "--color-info": "#93c5fd",
        "--color-info-soft": "#172554",
        "--color-info-soft-foreground": "#dbeafe",
        "--color-star": "#fcd34d",
        "--color-overlay": "rgba(0, 0, 0, 0.75)",
        "--color-focus-ring": "#facc15",
        "--gradient-hero": "linear-gradient(105deg, #2e1065 0%, #000000 45%, #022c22 100%)",
        "--gradient-brand": "linear-gradient(120deg, #6d28d9 0%, #4c1d95 100%)"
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
      "--border-width-control": "1px",
      "--color-border-control": "var(--color-border-strong)",
      "--border-width-panel": "1px",
      "--color-border-panel": "var(--color-border)",
      "--shadow-control": "none",
      "--shadow-control-hover": "none",
      "--shadow-control-active": "none",
      "--shadow-card": "0 1px 2px rgba(15, 23, 42, 0.06), 0 8px 20px -12px rgba(15, 23, 42, 0.18)",
      "--shadow-raised": "0 4px 6px -2px rgba(15, 23, 42, 0.05), 0 12px 24px -6px rgba(15, 23, 42, 0.10)",
      "--shadow-popover": "0 8px 16px -8px rgba(15, 23, 42, 0.12), 0 24px 48px -12px rgba(15, 23, 42, 0.18)",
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
      "--color-teal-soft": "#ecfdf5",
      "--color-teal-soft-foreground": "#064e3b",
      "--color-violet": "#5b21b6",
      "--color-violet-soft": "#ede9fe",
      "--color-violet-soft-foreground": "#4c1d95",
      "--color-rose": "#9f1239",
      "--color-rose-soft": "#fff1f2",
      "--color-rose-soft-foreground": "#881337",
      "--color-success": "#065f46",
      "--color-success-soft": "#ecfdf5",
      "--color-success-soft-foreground": "#064e3b",
      "--color-warning": "#92400e",
      "--color-warning-soft": "#fffbeb",
      "--color-warning-soft-foreground": "#78350f",
      "--color-danger": "#991b1b",
      "--color-danger-soft": "#fef2f2",
      "--color-danger-soft-foreground": "#7f1d1d",
      "--color-info": "#1e40af",
      "--color-info-soft": "#eff6ff",
      "--color-info-soft-foreground": "#1e3a8a",
      "--color-star": "#92400e",
      "--color-overlay": "rgba(0, 0, 0, 0.55)",
      "--color-focus-ring": "#5b21b6",
      "--gradient-hero": "linear-gradient(105deg, #ede9fe 0%, #f5f3ff 45%, #ccfbf1 100%)",
      "--gradient-brand": "linear-gradient(120deg, #5b21b6 0%, #2e1065 100%)",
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
      "tealSoft": "#f0fdfa",
      "tealSoftForeground": "#115e59",
      "violet": "#7c3aed",
      "violetSoft": "#f5f3ff",
      "violetSoftForeground": "#5b21b6",
      "rose": "#be123c",
      "roseSoft": "#fff1f2",
      "roseSoftForeground": "#9f1239",
      "success": "#047857",
      "successSoft": "#ecfdf5",
      "successSoftForeground": "#065f46",
      "warning": "#b45309",
      "warningSoft": "#fffbeb",
      "warningSoftForeground": "#92400e",
      "danger": "#b91c1c",
      "dangerSoft": "#fef2f2",
      "dangerSoftForeground": "#991b1b",
      "info": "#2563eb",
      "infoSoft": "#eff6ff",
      "infoSoftForeground": "#1e40af",
      "star": "#d97706",
      "overlay": "rgba(15, 23, 42, 0.45)",
      "focusRing": "#7c3aed"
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
        "tealSoft": "#042f2e",
        "tealSoftForeground": "#99f6e4",
        "violet": "#a78bfa",
        "violetSoft": "#2e1065",
        "violetSoftForeground": "#ddd6fe",
        "rose": "#fb7185",
        "roseSoft": "#4c0519",
        "roseSoftForeground": "#fecdd3",
        "success": "#34d399",
        "successSoft": "#022c22",
        "successSoftForeground": "#a7f3d0",
        "warning": "#fbbf24",
        "warningSoft": "#451a03",
        "warningSoftForeground": "#fde68a",
        "danger": "#f87171",
        "dangerSoft": "#450a0a",
        "dangerSoftForeground": "#fecaca",
        "info": "#60a5fa",
        "infoSoft": "#172554",
        "infoSoftForeground": "#bfdbfe",
        "star": "#fbbf24",
        "overlay": "rgba(2, 6, 23, 0.7)",
        "focusRing": "#a78bfa"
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
        "panel": 20
      },
      "border": {
        "control": {
          "width": 1,
          "role": "borderStrong"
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
      "tealSoft": "#ecfdf5",
      "tealSoftForeground": "#064e3b",
      "violet": "#5b21b6",
      "violetSoft": "#ede9fe",
      "violetSoftForeground": "#4c1d95",
      "rose": "#9f1239",
      "roseSoft": "#fff1f2",
      "roseSoftForeground": "#881337",
      "success": "#065f46",
      "successSoft": "#ecfdf5",
      "successSoftForeground": "#064e3b",
      "warning": "#92400e",
      "warningSoft": "#fffbeb",
      "warningSoftForeground": "#78350f",
      "danger": "#991b1b",
      "dangerSoft": "#fef2f2",
      "dangerSoftForeground": "#7f1d1d",
      "info": "#1e40af",
      "infoSoft": "#eff6ff",
      "infoSoftForeground": "#1e3a8a",
      "star": "#92400e",
      "overlay": "rgba(0, 0, 0, 0.55)",
      "focusRing": "#5b21b6"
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
        "tealSoft": "#042f2e",
        "tealSoftForeground": "#ccfbf1",
        "violet": "#c4b5fd",
        "violetSoft": "#2e1065",
        "violetSoftForeground": "#ede9fe",
        "rose": "#fda4af",
        "roseSoft": "#4c0519",
        "roseSoftForeground": "#ffe4e6",
        "success": "#6ee7b7",
        "successSoft": "#022c22",
        "successSoftForeground": "#d1fae5",
        "warning": "#fcd34d",
        "warningSoft": "#451a03",
        "warningSoftForeground": "#fef3c7",
        "danger": "#fca5a5",
        "dangerSoft": "#450a0a",
        "dangerSoftForeground": "#fee2e2",
        "info": "#93c5fd",
        "infoSoft": "#172554",
        "infoSoftForeground": "#dbeafe",
        "star": "#fcd34d",
        "overlay": "rgba(0, 0, 0, 0.75)",
        "focusRing": "#facc15"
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
        "panel": 20
      },
      "border": {
        "control": {
          "width": 1,
          "role": "borderStrong"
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
export const MYTUTOR_TOKENS = THEMES[DEFAULT_THEME_ID].cssVars;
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
    "xs": "6px",
    "sm": "8px",
    "md": "10px",
    "lg": "12px",
    "xl": "16px",
    "2xl": "20px",
    "full": "999px"
  },
  "shadows": {
    "none": "none",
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
    "sidebarWidth": "240px",
    "topbarHeight": "64px",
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
  "breakpoints": {
    "sm": "640px",
    "md": "768px",
    "lg": "1024px",
    "xl": "1280px",
    "2xl": "1440px",
    "3xl": "1536px"
  },
  "zIndex": {
    "base": "0",
    "sticky": "10",
    "header": "20",
    "drawer": "30",
    "modal": "40",
    "toast": "50"
  }
} as const;

/** Layout landmarks asserted by the fidelity tests. */
export const LAYOUT = {
  "sidebarWidth": "240px",
  "topbarHeight": "64px",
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
