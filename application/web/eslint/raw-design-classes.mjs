// Raw design-value detectors. Shared by the scan test (tests/design/no-raw-design-classes.spec.ts)
// and the lint rule (eslint/design-plugin.mjs), so both honour the same patterns and the same
// escape hatch.

/** A line containing this marker (with a reason after it) is an allowed raw use. */
export const ALLOW_RAW_MARKER = "design-allow-raw:";

const PALETTE =
  "slate|gray|zinc|neutral|stone|red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose";
const COLOUR_PREFIX =
  "bg|text|border|fill|stroke|from|to|via|ring|outline|divide|placeholder|decoration|accent|caret";
// Any utility that takes a colour value, so `shadow-white` or `ring-offset-black` are caught too.
const VALUE_PREFIX =
  "bg|text|border|fill|stroke|ring|from|to|via|outline|divide|placeholder|decoration|shadow|accent|caret|ring-offset";
// Brand-as-text: the brand fill is not a text colour. Text uses `text-brand-text`.
const BRAND_VAR = "(?:primary|color-brand|brand)";

/**
 * Matches raw text, comments included. Radius and shadow patterns start and end at a token
 * boundary so theme utilities (`rounded-card`, `shadow-control`) and CSS properties (`box-shadow`,
 * `drop-shadow-lg`, `text-shadow-lg`) do not match. They catch the size names (xs included), the
 * side variants (`rounded-t-lg`), arbitrary values (`rounded-[10px]`) and arbitrary variables
 * (`rounded-(--radius)`). Shadow patterns also skip property access (`shape.shadow`).
 */
export const RAW_DESIGN_CLASS_PATTERNS = [
  /(?<![\w-])rounded(?:-[trblse]{1,2})?(?:-(?:xs|sm|md|lg|xl|2xl|3xl))?(?![-\w])/,
  /(?<![\w-])rounded(?:-[trblse]{1,2})?-(?:\[|\()/,
  /(?<![\w.-])shadow(?:-(?:xs|sm|md|lg|xl|2xl|inner))?(?![-\w])/,
  /(?<![\w.-])shadow-(?:\[|\()/,
  new RegExp(`\\b(?:${COLOUR_PREFIX})-(?:${PALETTE})-\\d{2,3}\\b`),
  new RegExp(`\\b(?:${VALUE_PREFIX})-(?:white|black)(?![\\w-])`),
  // Type: a size comes from the scale (`text-sm`, `text-size-compact`, a role such as
  // `text-heading-2`) and a weight from the theme (`font-label`, `font-strong`, `font-heading`).
  /(?<![\w-])text-\[\d+(?:\.\d+)?px\](?![\w-])/,
  /(?<![\w-])font-(?:medium|semibold|bold|extrabold)(?![\w-])/,
  // A hand-built control sizes itself with `h-control*`, or comes from `buttonClass`/`fieldClass`;
  // a fixed `h-9` on a `rounded-control` element ignores the theme's control height.
  /rounded-control[^"'`]*(?<![\w-])(?:min-)?h-(?:8|9|10|11)(?![\w.[-])/,
  /(?<![\w-])(?:min-)?h-(?:8|9|10|11)(?![\w.[-])[^"'`]*rounded-control/,
  // Brand as text, class forms: `text-primary`, `text-brand/50`, `text-[var(--primary)]`.
  new RegExp(`(?<![\\w-])text-(?:primary|brand)(?:\\/\\d+)?(?![\\w-])`),
  new RegExp(`(?<![\\w-])text-\\[(?:color:)?var\\(--${BRAND_VAR}\\)\\]`),
  // Brand as text, declaration forms: CSS `color: var(--primary);` and style `color: "var(--primary)"`.
  new RegExp(`(?<![\\w-])color:\\s*["'\`]?var\\(--${BRAND_VAR}\\)`),
  // Hex that is not the start of an identifier or anchor (`#add-course` is not a colour).
  /#[0-9a-fA-F]{3,8}(?![\w-])/,
  /rgba?\(/,
  // Colour functions beyond rgb. Data-derived values use the escape hatch in later batches.
  /\b(?:hsla?|oklch|oklab|lab|lch)\(/,
];

/**
 * The marker's reason: the text after `design-allow-raw:` up to a block-comment closer `*\/` (or
 * the end of the line), trimmed. Returns null when the line has no marker, "" when it has no reason.
 */
export function markerReason(line) {
  const at = line.indexOf(ALLOW_RAW_MARKER);
  if (at < 0) return null;
  const rest = line.slice(at + ALLOW_RAW_MARKER.length);
  const closer = rest.indexOf("*/");
  return (closer >= 0 ? rest.slice(0, closer) : rest).trim();
}

const RADIUS_DECLARATION = /(?<![\w-])(?:border(?:-(?:top|bottom)-(?:left|right))?-)?radius\s*:\s*([^;{}]*)/;
const SHADOW_DECLARATION = /(?<![\w-])box-shadow\s*:\s*([^;{}]*)/;

/** Replaces var(...) references so theme variables never count as literal values. */
function withoutVars(value) {
  return value.replace(/var\([^)]*\)/g, " ").replace(/!important/g, " ");
}

/**
 * True when a radius value carries a literal length: any token with a digit other than zero,
 * a `%` value, `inherit`, `none` and `var(...)` pass. `0 10px 10px 0` is raw (the 10px tokens).
 */
export function isRawRadiusValue(value) {
  return withoutVars(value)
    .split(/\s+/)
    .filter(Boolean)
    .some(token => /\d/.test(token) && !/^0+(?:\.0+)?(?:px|rem|em)?$/.test(token) && !/%$/.test(token));
}

/** True when a box-shadow value names a raw colour keyword (`white`, `black`). */
export function isRawShadowValue(value) {
  return /(?<![\w-])(?:white|black)(?![\w-])/.test(withoutVars(value));
}

// Arbitrary values already owned by a dedicated pattern. Keeping them out of the
// fixed-length check stops one class from producing two reports.
const DEDICATED_ARBITRARY = /(?<![\w-])(?:text|rounded(?:-[trblse]{1,2})?|shadow)-\[[^\]]*\]/g;

/**
 * True when a class token is an arbitrary fixed length that should be a named
 * token instead: `w-[320px]`, `gap-[3px]`, `max-h-[calc(100dvh-15rem)]`.
 * Token references (`var(...)`), percentages, viewport units and character
 * measures are not fixed lengths and pass. Font size, radius and shadow
 * arbitrary values are left to their dedicated patterns.
 */
export function hasRawFixedLength(text) {
  return /-\[[^\]]*\b\d+(?:\.\d+)?(?:px|rem)\b[^\]]*\]/.test(
    text.replace(DEDICATED_ARBITRARY, " "),
  );
}

/** The CSS declaration that breaks the radius or box-shadow rule on this line, or null. */
export function cssDeclarationViolation(line) {
  const radius = RADIUS_DECLARATION.exec(line);
  if (radius && isRawRadiusValue(radius[1])) return "raw border-radius value";
  const shadow = SHADOW_DECLARATION.exec(line);
  if (shadow && isRawShadowValue(shadow[1])) return "raw box-shadow colour";
  return null;
}

/**
 * Scans one file's text. A raw line is allowed when it, or the line directly above it, carries
 * the marker with a non-empty reason. A marker with no reason is reported in `missingReasons`
 * wherever it appears. CSS files also get the declaration checks.
 */
export function scanSource(content, extension) {
  const lines = content.split(/\r?\n/);
  const reasons = lines.map(markerReason);
  const hits = [];
  const missingReasons = [];
  lines.forEach((line, index) => {
    if (reasons[index] === "") missingReasons.push({ line: index + 1, text: line.trim() });
    const fixedLength =
      (extension === ".ts" || extension === ".tsx") && hasRawFixedLength(line);
    const why =
      RAW_DESIGN_CLASS_PATTERNS.some(pattern => pattern.test(line))
        ? "raw design value"
        : fixedLength
          ? "raw fixed length"
          : extension === ".css"
            ? cssDeclarationViolation(line)
            : null;
    if (!why) return;
    const allowed = Boolean(reasons[index]) || (index > 0 && Boolean(reasons[index - 1]));
    if (!allowed) hits.push({ line: index + 1, text: line.trim(), why });
  });
  return { hits, missingReasons };
}
