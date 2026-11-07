// Raw design-value detectors. Shared by the scan test (tests/design/no-raw-design-classes.spec.ts)
// and the lint rule added in a later task, so both honour the same patterns and the same escape hatch.

/** A line containing this marker (with a reason after it) is an allowed raw use. */
export const ALLOW_RAW_MARKER = "design-allow-raw:";

const PALETTE =
  "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
const COLOUR_PREFIX =
  "bg|text|border|fill|stroke|from|to|via|ring|outline|divide|placeholder|decoration";

/**
 * Matches raw text, comments included. Radius and shadow patterns start and end at a token
 * boundary so theme utilities (`rounded-card`, `shadow-control`) and CSS properties (`box-shadow`)
 * do not match. They still catch the size names, the side variants (`rounded-t-lg`) and
 * arbitrary values (`rounded-[10px]`).
 */
export const RAW_DESIGN_CLASS_PATTERNS = [
  /(?<![\w-])rounded(?:-[trblse]{1,2})?(?:-(?:sm|md|lg|xl|2xl|3xl))?(?![-\w])/,
  /(?<![\w-])rounded(?:-[trblse]{1,2})?-\[/,
  /(?<![\w-])shadow(?:-(?:sm|md|lg|xl|2xl))?(?![-\w])/,
  /(?<![\w-])shadow-\[/,
  new RegExp(`\\b(?:${COLOUR_PREFIX})-(?:${PALETTE})-\\d{2,3}\\b`),
  /\b(?:bg|text|border|fill|stroke|ring)-(?:white|black)\b/,
  /#[0-9a-fA-F]{3,8}\b/,
  /rgba?\(/,
];
