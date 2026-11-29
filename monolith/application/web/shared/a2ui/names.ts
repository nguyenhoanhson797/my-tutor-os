/**
 * The catalog's identity and name lists.
 *
 * Kept separate from `./catalog` so a product page (the `/design` gallery) can
 * read the lists without importing CopilotKit's standard catalog.
 */
export const MYTUTOROS_A2UI_CATALOG_ID = "mytutoros/ui@1";

/** Names the agent can never ask for. */
export const A2UI_OMITTED_NAMES = ["Map"] as const;

/** Names drawn by an adapter over `@/shared/ui`. */
export const A2UI_KIT_OVERRIDE_NAMES = [
  "Title",
  "Text",
  "Caption",
  "Label",
  "Button",
  "TextField",
  "TextArea",
  "Select",
  "CheckBox",
  "RadioGroup",
  "Card",
  "Modal",
  "Tooltip",
] as const;

/**
 * Names that stay on the library component: the kit has no primitive to adapt
 * (Table, Chart, Math, FlashcardFlip) or, for Popover, the sub-components read
 * a private context only the library's Popover provides.
 */
export const A2UI_LIBRARY_OVERRIDE_NAMES = [
  "Table",
  "Chart",
  "Math",
  "FlashcardFlip",
  "Popover",
] as const;

/**
 * Every name the catalog replaces: the kit adapters, then the names that stay
 * on the library component. The export test holds the catalog to this list.
 */
export const A2UI_OVERRIDE_NAMES = [
  ...A2UI_KIT_OVERRIDE_NAMES,
  ...A2UI_LIBRARY_OVERRIDE_NAMES,
] as const;

export type A2UIOverrideName = (typeof A2UI_OVERRIDE_NAMES)[number];
