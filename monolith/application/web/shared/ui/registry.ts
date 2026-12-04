/**
 * Component + theme registry.
 *
 * This is the stable contract a future component/theme plugin can target:
 *   - a plugin declares themes (token role maps) or component variants;
 *   - the host registers them here at startup;
 *   - feature code keeps importing from `@/shared/ui`, never from the plugin.
 *
 * Runtime third-party code loading is intentionally NOT implemented: executing
 * untrusted component code in the app is a security decision, not a UI one.
 */

import {
  THEMES,
  THEME_IDS,
  type ThemeDefinition,
} from "@/shared/design/generated/tokens";

export type ComponentCategory = "primitive" | "atom" | "molecule" | "pattern" | "shell";
export type ComponentStatus = "stable" | "experimental" | "deprecated";

export interface ComponentContract {
  id: string;
  category: ComponentCategory;
  version: number;
  description: string;
  variants?: readonly string[];
  sizes?: readonly string[];
  slots?: readonly string[];
  tokens: readonly string[];
  a11y?: string;
  status: ComponentStatus;
}

export const COMPONENT_REGISTRY: Record<string, ComponentContract> = {
  Button: {
    id: "Button",
    category: "atom",
    version: 5,
    description:
      "The single boxed-button component; it renders a native button or anchor and compiles buttonClass, so there is one recipe for size, edge, shadow and hover.",
    variants: [
      "primary",
      "ink",
      "secondary",
      "soft",
      "success",
      "start",
      "danger",
      "danger-soft",
      "danger-text",
      "outline",
      "ghost",
      "link",
    ],
    sizes: ["sm", "md", "lg"],
    tokens: [
      "brand",
      "brand.hover",
      "brand.text",
      "brandForeground",
      "ink",
      "teal",
      "success",
      "danger",
      "secondary",
      "radius.control",
      "shadow.control",
    ],
    a11y: "Native button/anchor semantics, a real focus-visible ring, and aria-busy while loading.",
    status: "stable",
  },
  ConfirmDialog: {
    id: "ConfirmDialog",
    category: "molecule",
    version: 1,
    description: "Confirm/cancel prompt on the shared Dialog; the danger tone marks destructive actions.",
    variants: ["default", "danger"],
    slots: ["title", "body", "actions"],
    tokens: ["surface", "border.panel", "radius.card", "shadow.popover"],
    a11y: "Dialog focus trap, Escape and backdrop close; Cancel takes initial focus so Enter never confirms.",
    status: "stable",
  },
  OverlayPanel: {
    id: "OverlayPanel",
    category: "molecule",
    version: 1,
    description: "Non-centred overlay surface: bottom context sheet on touch, right companion panel on desktop; body scrolls inside the panel so the shell keeps the page scroll.",
    variants: ["bottom", "right"],
    slots: ["title", "body", "footer"],
    tokens: ["overlay", "surface.raised", "border.panel", "radius.panel", "shadow.popover"],
    a11y: "Dialog focus trap and restore, Escape and backdrop close, labelled by its title.",
    status: "stable",
  },
  Card: {
    id: "Card",
    category: "molecule",
    version: 3,
    description: "Surface with the theme's card radius, panel border and resting shadow.",
    variants: ["default", "interactive"],
    slots: ["header", "body", "footer"],
    tokens: ["surface", "border.panel", "radius.card", "shadow.card"],
    status: "stable",
  },
  Badge: {
    id: "Badge",
    category: "atom",
    version: 3,
    description: "Tinted status pill with a readable foreground token.",
    variants: ["neutral", "info", "success", "warning", "danger", "violet", "rose", "teal"],
    tokens: ["surface", "*-soft", "*-soft-foreground"],
    status: "stable",
  },
  LessonOutline: {
    id: "LessonOutline",
    category: "pattern",
    version: 2,
    description:
      "Read-only course outline in a labelled navigation landmark: modules with their lessons, the open lesson marked and either links or picker buttons. A lesson may carry its learner state (completed, current, upcoming) as a text tag beside the row.",
    slots: ["module", "lesson", "status"],
    tokens: ["surface", "accent", "border", "text.muted", "teal", "success.soft", "info.soft"],
    a11y:
      "A nav landmark named Course outline; the current lesson carries aria-current and rows keep a visible focus ring. A state tag is a sibling of the row, so a lesson link stays named by its title and the state is read as its own text, with an icon and a word rather than colour alone.",
    status: "stable",
  },
  LessonOrdinalChip: {
    id: "LessonOrdinalChip",
    category: "atom",
    version: 1,
    description:
      "The lesson's place in its course: \"Lesson 2 of 5\", on the soft brand pill the studio's lesson hero and the learner header share.",
    slots: ["label"],
    tokens: ["accent", "brand.soft.foreground", "radius.chip"],
    a11y: "Plain text in a span; the ordinal is its own accessible name and no colour alone carries it.",
    status: "stable",
  },
  ProgressBar: {
    id: "ProgressBar",
    category: "atom",
    version: 2,
    description: "Rounded progress track used by learning and marketplace cards.",
    variants: ["primary", "success", "warning", "violet", "rose", "teal", "ink"],
    sizes: ["sm", "md"],
    tokens: ["surface.muted", "brand", "success", "teal"],
    a11y: "role=progressbar with aria-valuenow.",
    status: "stable",
  },
  SearchField: {
    id: "SearchField",
    category: "atom",
    version: 2,
    description: "Search input with the shell styling and clear affordance.",
    tokens: ["surface", "border", "text.subtle", "radius.control", "shadow.focus"],
    a11y: "Requires a label prop; renders aria-label.",
    status: "stable",
  },
  SegmentedControl: {
    id: "SegmentedControl",
    category: "molecule",
    version: 1,
    description: "antd Segmented with the product track/selected tokens.",
    tokens: ["surface", "surface.muted", "radius.md"],
    status: "stable",
  },
  Select: {
    id: "Select",
    category: "atom",
    version: 1,
    description: "antd Select behind a kit contract: one accessible name, a typed value, dark tokens outside AntdProvider; rests on the field shadow role.",
    tokens: ["surface", "border", "radius.md", "shadow.field"],
    a11y: "combobox named by its label.",
    status: "stable",
  },
  BrandLogo: {
    id: "BrandLogo",
    category: "atom",
    version: 1,
    description: "MyTutorOS logo from /brand SVGs; switches to the dark wordmark on dark themes.",
    variants: ["symbol", "word", "full"],
    tokens: ["colorScheme"],
    a11y: "img with the product name, or hidden when decorative.",
    status: "stable",
  },
  CoverArt: {
    id: "CoverArt",
    category: "molecule",
    version: 1,
    description: "Deterministic abstract course artwork for missing cover URLs.",
    variants: ["6 palettes", "5 motifs"],
    tokens: ["brand", "teal", "violet", "ink"],
    a11y: "role=img with a course-cover label.",
    status: "stable",
  },
  PageContainer: {
    id: "PageContainer",
    category: "pattern",
    version: 1,
    description: "Product page frame: the content-narrow width inside the shell's padding, with a reading-width form variant that keeps the same left edge.",
    variants: ["full", "form"],
    tokens: ["layout.content-narrow", "dimension.reading"],
    status: "stable",
  },
  PageHeader: {
    id: "PageHeader",
    category: "pattern",
    version: 1,
    description: "Page intro with eyebrow, title, description, icon and actions.",
    slots: ["icon", "title", "description", "actions"],
    tokens: ["text", "text.muted", "brand"],
    status: "stable",
  },
  SectionHeader: {
    id: "SectionHeader",
    category: "pattern",
    version: 1,
    description: "Card/section title row with optional action.",
    slots: ["icon", "title", "description", "action"],
    tokens: ["text", "text.muted"],
    status: "stable",
  },
  AppShell: {
    id: "AppShell",
    category: "shell",
    version: 2,
    description: "Product shell: 64px top bar (Learn, Marketplace, Account), 44px section row, optional 320px rail.",
    slots: ["topbar", "subnav", "rail", "children"],
    tokens: ["layout.topbarHeight", "layout.subnavHeight", "layout.railWidth", "surface", "canvas", "page.pattern"],
    status: "experimental",
  },
  WorkspaceShell: {
    id: "WorkspaceShell",
    category: "shell",
    version: 1,
    description: "Top-nav shell for marketplace and studio routes.",
    slots: ["brand", "nav", "search", "actions", "children"],
    tokens: ["layout.topbarHeight", "surface", "border"],
    status: "experimental",
  },
  StudioShell: {
    id: "StudioShell",
    category: "shell",
    version: 2,
    description: "Workspace nav plus course tabs and a three-pane builder body.",
    slots: ["nav", "courseHeader", "tabs", "actions", "children"],
    tokens: ["layout.studioOutlineWidth", "layout.studioCanvasWidth", "layout.studioInspectorWidth", "brand", "brand.hover", "brand.text"],
    status: "experimental",
  },
};

const registered = new Map<string, ComponentContract>();

/** Register a host or plugin component contract at startup. */
export function registerComponentContract(contract: ComponentContract): void {
  registered.set(contract.id, contract);
}

export function componentContracts(): readonly ComponentContract[] {
  return [...Object.values(COMPONENT_REGISTRY), ...registered.values()];
}

/** Theme registry exposed to the appearance UI and future theme plugins. */
export const THEME_REGISTRY: Record<string, ThemeDefinition> = THEMES;
export const THEME_ORDER = THEME_IDS;

export interface UiPluginManifest {
  id: string;
  version: string;
  /** Themes contributed by the plugin, keyed by id. */
  themes?: Record<string, ThemeDefinition>;
  /** Extra variants for registered components, keyed by component id. */
  variants?: Record<string, Record<string, Record<string, string>>>;
  /** Components that conform to a registered contract id. */
  components?: string[];
}

/**
 * Validate a plugin manifest without executing it. Runtime installation is a
 * later, explicitly authorised feature; this function is the gate it will use.
 */
export function validatePluginManifest(manifest: UiPluginManifest): string[] {
  const errors: string[] = [];
  if (!/^[a-z0-9][a-z0-9-]*$/.test(manifest.id)) errors.push("invalid plugin id");
  if (!manifest.version) errors.push("missing version");
  for (const id of Object.keys(manifest.themes ?? {})) {
    if (THEME_REGISTRY[id]) errors.push(`theme id already registered: ${id}`);
  }
  for (const componentId of manifest.components ?? []) {
    if (!COMPONENT_REGISTRY[componentId]) {
      errors.push(`unknown component contract: ${componentId}`);
    }
  }
  return errors;
}
