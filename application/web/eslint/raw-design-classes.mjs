// Raw design-value detectors. Shared by the scan test (tests/design/no-raw-design-classes.spec.ts)
// and the lint rule added in a later task, so both honour the same patterns and the same escape hatch.

/** A line containing this marker (with a reason after it) is an allowed raw use. */
export const ALLOW_RAW_MARKER = "design-allow-raw:";

const PALETTE =
  "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
const COLOUR_PREFIX =
  "bg|text|border|fill|stroke|from|to|via|ring|outline|divide|placeholder|decoration|accent|caret";
// Any utility that takes a colour value, so `shadow-white` or `ring-offset-black` are caught too.
const VALUE_PREFIX =
  "bg|text|border|fill|stroke|ring|from|to|via|outline|divide|placeholder|decoration|shadow|accent|caret|ring-offset";

/**
 * Matches raw text, comments included. Radius and shadow patterns start and end at a token
 * boundary so theme utilities (`rounded-card`, `shadow-control`) and CSS properties (`box-shadow`,
 * `drop-shadow-lg`, `text-shadow-lg`) do not match. They catch the size names (xs included), the
 * side variants (`rounded-t-lg`), arbitrary values (`rounded-[10px]`) and arbitrary variables
 * (`rounded-(--radius)`).
 */
export const RAW_DESIGN_CLASS_PATTERNS = [
  /(?<![\w-])rounded(?:-[trblse]{1,2})?(?:-(?:xs|sm|md|lg|xl|2xl|3xl))?(?![-\w])/,
  /(?<![\w-])rounded(?:-[trblse]{1,2})?-(?:\[|\()/,
  /(?<![\w-])shadow(?:-(?:xs|sm|md|lg|xl|2xl))?(?![-\w])/,
  /(?<![\w-])shadow-(?:\[|\()/,
  new RegExp(`\\b(?:${COLOUR_PREFIX})-(?:${PALETTE})-\\d{2,3}\\b`),
  new RegExp(`\\b(?:${VALUE_PREFIX})-(?:white|black)(?![\\w-])`),
  // Brand as text: the brand fill is not a text colour. Use `text-brand-text`.
  /(?<![\w-])text-(?:primary|\[(?:color:)?var\(--primary\)\])(?![\w-])/,
  /(?<![\w-])text-\[(?:color:)?var\(--color-brand\)\]/,
  /#[0-9a-fA-F]{3,8}\b/,
  /rgba?\(/,
  // Colour functions beyond rgb. Data-derived values use the escape hatch in later batches.
  /\b(?:hsla?|oklch|oklab|lab|lch)\(/,
];
