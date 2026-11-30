/**
 * The catalog's identity and name lists.
 *
 * Kept separate from `./catalog` so a product page (the `/design` gallery) can
 * read the lists without importing CopilotKit's standard catalog.
 */
export const MYTUTOROS_A2UI_CATALOG_ID = "mytutoros/ui@1";

/**
 * Names v1 refuses outright (`docs/design/81-a2ui-threat-review.md` §5).
 *
 * A2UI v1 is read-only: a surface displays, navigates under the V6 URL policy
 * and flips a flashcard. It never collects input, submits a form, or draws
 * model-authored HTML, SVG, media from an arbitrary host, or a card that can
 * misrepresent a destination. Omitting the name is the structural control: the
 * agent never sees it, so it cannot ask for it.
 */
export const A2UI_OMITTED_NAMES = [
  // Collection: the form stack and every input.
  "Form",
  "TextField",
  "TextArea",
  "Select",
  "CheckBox",
  "Radio",
  "RadioGroup",
  "Slider",
  "SegmentedControl",
  "ChoicePicker",
  "DateTimeInput",
  // Markup, media and cards with model-chosen destinations.
  "HtmlView",
  "Svg",
  "Markdown",
  "Favicon",
  "LinkCard",
  "EntityCard",
  "ImageGrid",
  "Video",
  "AudioPlayer",
  "CarouselMediaItem",
  "Pressable",
  "Map",
] as const;

/** Names drawn by an adapter over `@/shared/ui`. */
export const A2UI_KIT_OVERRIDE_NAMES = [
  "Title",
  "Text",
  "Caption",
  "Label",
  "Button",
  "Card",
  "Modal",
  "Tooltip",
  "Image",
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

/**
 * Built-in functions the model may call. `openUrl` is not here, but see the
 * export test and doc 80: the library ships its 16 built-ins with every
 * catalog and exposes no API to remove one, so the function stays in the
 * exported JSON and the validator refuses it (V11).
 */
export const A2UI_REFUSED_FUNCTION_NAMES = ["openUrl"] as const;
