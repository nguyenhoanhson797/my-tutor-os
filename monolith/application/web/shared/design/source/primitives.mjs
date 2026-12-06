/**
 * Primitive design values. This file is the raw scale layer: it knows nothing
 * about roles, components or themes. Build-time only — the app consumes the
 * generated artifacts in ../generated.
 *
 * Plain ESM (not TypeScript) so `node scripts/build-tokens.mjs` runs without a
 * transpiler on Node 22 and Node 26. Keep it dependency-free.
 */

export const palette = {
  white: "#ffffff",
  black: "#000000",
  slate: {
    50: "#f8fafc",
    100: "#f1f5f9",
    200: "#e2e8f0",
    300: "#cbd5e1",
    400: "#94a3b8",
    500: "#64748b",
    600: "#475569",
    700: "#334155",
    800: "#1e293b",
    900: "#0f172a",
    950: "#020617",
  },
  blue: {
    50: "#eff6ff",
    100: "#dbeafe",
    200: "#bfdbfe",
    300: "#93c5fd",
    500: "#3b82f6",
    600: "#2563eb",
    700: "#1d4ed8",
    800: "#1e40af",
    900: "#1e3a8a",
  },
  sky: {
    50: "#f0f9ff",
    100: "#e0f2fe",
    200: "#bae6fd",
  },
  teal: {
    50: "#f0fdfa",
    100: "#ccfbf1",
    500: "#14b8a6",
    600: "#0d9488",
    700: "#0f766e",
    800: "#115e59",
  },
  emerald: {
    50: "#ecfdf5",
    600: "#059669",
    700: "#047857",
    800: "#065f46",
  },
  amber: {
    50: "#fffbeb",
    100: "#fef3c7",
    600: "#d97706",
    700: "#b45309",
    800: "#92400e",
  },
  rose: {
    50: "#fff1f2",
    600: "#e11d48",
    700: "#be123c",
    800: "#9f1239",
  },
  red: {
    50: "#fef2f2",
    600: "#dc2626",
    700: "#b91c1c",
    800: "#991b1b",
  },
  violet: {
    50: "#f5f3ff",
    100: "#ede9fe",
    500: "#8b5cf6",
    600: "#7c3aed",
    700: "#5b21b6",
  },
  gray: {
    50: "#f9fafb",
    100: "#f3f4f6",
    200: "#e5e7eb",
    300: "#d1d5db",
    400: "#9ca3af",
    500: "#6b7280",
    600: "#4b5563",
    700: "#374151",
    800: "#1f2937",
    900: "#111827",
  },
};

export const typography = {
  fontFamily: {
    sans: "var(--font-sans)",
    serif: "var(--font-serif)",
    mono: "ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, 'Liberation Mono', monospace",
  },
  // [size, line-height, letter-spacing]
  fontSize: {
    micro: ["11px", "14px", "0.01em"],
    caption: ["12px", "16px", "0"],
    xs: ["12px", "16px", "0"],
    compact: ["13px", "18px", "0"],
    sm: ["14px", "20px", "0"],
    base: ["16px", "24px", "0"],
    lg: ["18px", "28px", "-0.01em"],
    xl: ["20px", "28px", "-0.01em"],
    "2xl": ["24px", "32px", "-0.015em"],
    "3xl": ["30px", "36px", "-0.02em"],
    "4xl": ["36px", "42px", "-0.025em"],
    "5xl": ["48px", "52px", "-0.03em"],
  },
  fontWeight: {
    regular: "400",
    medium: "500",
    semibold: "600",
    bold: "700",
    extrabold: "800",
  },
};

export const radii = {
  // Micro radius for dense data marks (heatmap cells). Not a role radius.
  micro: "2px",
  xs: "6px",
  sm: "8px",
  md: "10px",
  lg: "12px",
  xl: "16px",
  "2xl": "20px",
  full: "999px",
};

/**
 * Theme-independent shadows only. Card, raised and popover shadows are theme
 * shape (`shape.shadow` in shared/design/themes/*.theme.json).
 */
export const shadows = {
  // An invisible zero shadow, not the keyword `none`: a generated --shadow-* that
  // Tailwind composes with a ring must be a valid box-shadow layer (theme-compile.mjs NO_SHADOW).
  none: "0 0 #0000",
  focus: "0 0 0 3px color-mix(in srgb, var(--color-focus-ring) 28%, transparent)",
};

export const motion = {
  fast: "120ms",
  base: "180ms",
  slow: "240ms",
  slower: "320ms",
  ease: "cubic-bezier(0.2, 0, 0, 1)",
  "ease-out": "cubic-bezier(0.16, 1, 0.3, 1)",
};

/**
 * Layout contract measured from assets/mockups (1536x1024):
 *  - product shell: 64 topbar + Learn's section menu (240 left column from 1024px;
 *    below that a 44 row, 56 on mobile where the icon sits above the label) + 320 rail
 *  - discover: 220 filters + 4-up grid + 300 rail
 *  - builder: 260 outline + 760 canvas + 320 inspector
 * Landmark tests assert these values.
 */
export const layout = {
  topbarHeight: "64px",
  subnavHeight: "44px",
  subnavHeightMobile: "56px",
  sidebarWidth: "240px",
  railWidth: "320px",
  gutter: "24px",
  contentMax: "1440px",
  contentNarrow: "1100px",
  marketFiltersWidth: "220px",
  marketRailWidth: "300px",
  studioOutlineWidth: "260px",
  studioCanvasWidth: "760px",
  studioInspectorWidth: "320px",
  settingsNavWidth: "240px",
  controlHeight: "36px",
  controlHeightSm: "32px",
  controlHeightLg: "44px",
  iconButton: "36px",
  navItemHeight: "40px",
  coverRatio: "16 / 9",
};

/**
 * Fixed component widths and heights that are not part of the page landmarks
 * above. These replace one-off pixel values in components. Nothing here scales
 * with the theme's space unit; a value that should scale uses the spacing scale
 * or a `--pad-*`/`--gap-*` token instead.
 */
export const dimensions = {
  // Page and panel landmarks.
  contentFeature: "1180px",
  reading: "760px",
  settingsList: "272px",
  settingsNavExpanded: "248px",
  settingsTour: "340px",
  panel: "420px",
  panelTall: "620px",
  panelViewportOffset: "170px",
  // Modal widths.
  modalSm: "400px",
  modalMd: "500px",
  modalLg: "600px",
  modalXl: "800px",
  // Form fields and setting rows.
  fieldNarrow: "260px",
  field: "320px",
  fieldWide: "360px",
  fieldVw: "48vw",
  fieldVwTight: "40vw",
  select: "200px",
  selectWide: "220px",
  taskModel: "16rem",
  settingsTextarea: "96px",
  // Menus, lists and empty states.
  popover: "248px",
  settingsScroll: "24rem",
  settingsScrollXl: "calc(100dvh - 15rem)",
  settingsEmpty: "18rem",
  providerCard: "22rem",
  providerList: "min(28rem, 50dvh)",
  // Discover and studio.
  course: "160px",
  courseCard: "18rem",
  carousel: "220px",
  carouselMd: "240px",
  lessonSwitcher: "220px",
  lessonSwitcherWide: "320px",
  tutorAnchor: "190px",
  search: "min(22rem, 40vw)",
  studioHeader: "42vw",
  studioHeaderMd: "26rem",
  blockTile: "72px",
  blockDrawer: "min(360px, 92%)",
  // Dialogs and viewport-bound panels.
  dialogHeight: "90vh",
  dialogCapHeight: "min(90vh, 52rem)",
  adminDialogHeight: "85vh",
  tutorViewport: "calc(100dvh - 4rem)",
  agentHomeViewport: "calc(100dvh - var(--layout-chrome-height) - 2rem)",
  settingsLoading: "60vh",
  settingsSidebar: "70dvh",
  capabilityGate: "50vh",
  tutorDrawer: "min(420px, 100vw)",
  notificationDrawer: "min(380px, 100vw)",
  // The agent activity drawer's two-pane layout (item 79, 720 px in the 1440
  // mock): the tree and one event's detail side by side.
  activityDrawer: "min(720px, 100vw)",
  activityDetail: "320px",
  // Tables and media.
  usageTable: "720px",
  usageColumn: "220px",
  thumbnail: "112px",
  composerSkeleton: "5.5rem",
};

/**
 * Sub-control spacing and line lengths that must stay exact. Unlike the theme
 * spacing scale, these are tied to a control's own geometry or to a dense data
 * mark, so scaling them with `--space-unit` would break the mark.
 */
export const micro = {
  iconIndent: "24px",
  iconIndentTight: "23px",
  handleOffset: "5px",
  leadingControl: "18px",
  leadingMicro: "11px",
  blurSubtle: "1px",
  blurSoft: "2px",
  decorativeRingWidth: "28px",
  pageInset: "2rem",
  pageInsetSm: "3rem",
};

/**
 * Square component sizes. `icon` is a glyph, `avatar` is a square container
 * (avatar, icon tile or empty-state mark), `switch` is the toggle geometry and
 * `heatmap` is the dense activity grid.
 */
export const sizes = {
  icon: {
    "2xs": "14px",
    xs: "16px",
    sm: "20px",
    md: "24px",
    lg: "28px",
  },
  avatar: {
    xs: "24px",
    sm: "28px",
    md: "32px",
    lg: "36px",
    xl: "40px",
    "2xl": "44px",
    "3xl": "48px",
    "4xl": "56px",
  },
  switch: {
    track: "32px",
    trackHeight: "18px",
    knob: "12px",
    on: "16px",
    off: "2px",
    smTrack: "36px",
    smTrackHeight: "20px",
    smKnob: "16px",
    smOn: "16px",
    smOff: "2px",
  },
  heatmap: {
    cell: "11px",
    legend: "10px",
    gap: "3px",
  },
};

export const breakpoints = {
  sm: "640px",
  md: "768px",
  lg: "1024px",
  xl: "1280px",
  // The Discover layout switches to four cards and a right rail here.
  market: "1400px",
  "2xl": "1440px",
  "3xl": "1536px",
};

export const zIndex = {
  base: "0",
  sticky: "10",
  header: "20",
  drawer: "30",
  modal: "40",
  toast: "50",
  dialog: "100",
};
