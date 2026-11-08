/**
 * design/no-raw-design-classes
 *
 * Reports raw design values (palette utilities, white/black utilities, arbitrary or size-named
 * radius and shadow classes, brand-as-text, hex and rgb colours) in feature code. The pattern list is
 * shared with the scan test (tests/design/no-raw-design-classes.spec.ts) through
 * eslint/raw-design-classes.mjs, so both honour the same values and the same escape hatch.
 *
 * WHAT IS CHECKED (precise matching)
 *
 * A string literal or template chunk is "class-like" when one of these holds:
 *   1. It is the value of a JSX `className` or `class` attribute. Conditional, logical, array,
 *      object-value and template-literal parts of that expression are included, so
 *      `className={cond ? "a" : "b"}` and `` className={`x ${y}`} `` are both covered.
 *   2. It is an argument of `cn`, `clsx`, `cva`, `twMerge` or `classNames`, including nested object,
 *      array, conditional and template values (for example the variants of a `cva` call).
 *   3. It is the value of a property inside a `style={{ ... }}` object. The pattern list also
 *      applies to these values, and the style properties below have their own checks.
 *   4. Otherwise (a plain string such as a constant or a `tile:` field), it tokenises on whitespace
 *      into at least two Tailwind-like tokens, or into a single token that starts with a utility
 *      prefix (`bg-`, `text-`, `border-`, `rounded-`, `shadow-`, `ring-`, ...), optionally after
 *      variants (`hover:`, `md:`). A Tailwind-like token is lowercase, has no spaces, uses only
 *      `a-z 0-9 : / _ - [ ] ( ) . % , =` and contains one of `- : / [ (`.
 *
 * Not class-like, so never checked: URLs, anchors (`href="#add-course"`), element ids, import
 * paths, identifiers, and English prose (`"// rounded corners"`, `"Rounded corners"`).
 *
 * Each physical line of a checked string is tested against every pattern in
 * RAW_DESIGN_CLASS_PATTERNS. One error is reported per (line, pattern) pair, so
 * `className="rounded-lg bg-slate-100"` gives two errors.
 *
 * STYLE PROPERTIES (inside `style={{ ... }}` objects only)
 *   - `color` whose value is `white`, `black`, or `var(--primary|--color-brand|--brand|--destructive)`
 *     (text in the brand or destructive fill; use the text roles instead).
 *   - any `...Radius` property whose value is a literal length: a non-zero number (React reads a
 *     number as px) or a string with a literal length. `0`, `%`, `inherit` and `var(...)` pass.
 *   - `boxShadow` whose value names `white` or `black`.
 *
 * ESCAPE HATCH
 *
 * A line is allowed when it, or the line directly above it, contains `design-allow-raw:` followed
 * by a non-empty reason (the reason runs to a closing `*\/` or to the end of the line, trimmed). A
 * marker with no reason is itself an error (`missingReason`), reported once per line anywhere in
 * the file, so an escape hatch cannot be added silently.
 *
 * NOT CHECKED
 *
 * CSS modules and stylesheets (the scan test covers them), vendored code and generated files
 * (out of the lint block's `files` globs), and JSX text.
 */

import {
  ALLOW_RAW_MARKER,
  RAW_DESIGN_CLASS_PATTERNS,
  isRawRadiusValue,
  isRawShadowValue,
  markerReason,
} from "./raw-design-classes.mjs";

const MESSAGE =
  "Use theme-owned names (rounded-chip|control|card|panel, shadow-control|card|raised|popover, role colours). See DESIGN_SYSTEM.md.";

const CLASS_FUNCTIONS = new Set(["cn", "clsx", "cva", "twMerge", "classNames"]);
const TOKEN_CHARS = /^!?[a-z0-9:/_[\]().%,=-]+$/;
const SEPARATOR = /[-:/[(]/;
const UTILITY_PREFIX =
  /^(?:[a-z0-9-]+:)*!?-?(?:bg|text|border|rounded|shadow|ring|outline|from|to|via|fill|stroke|divide|placeholder|decoration|accent|caret|ring-offset)-/;
const STYLE_ATTRIBUTE = "style";
const CLASS_ATTRIBUTES = new Set(["className", "class"]);
const PASS_THROUGH = new Set([
  "Property",
  "ObjectExpression",
  "ArrayExpression",
  "ConditionalExpression",
  "LogicalExpression",
  "TemplateLiteral",
  "JSXExpressionContainer",
]);
const STYLE_TEXT_COLOUR = /^(?:white|black|var\(--(?:primary|color-brand|brand|destructive)\))$/i;

/** A utility-like string, not a sentence: whitespace tokens that look like Tailwind classes. */
function isClassLikeText(text) {
  const tokens = text.split(/\s+/).filter(Boolean);
  if (tokens.length === 0) return false;
  if (tokens.length === 1) return UTILITY_PREFIX.test(tokens[0]);
  const utilityTokens = tokens.filter(token => TOKEN_CHARS.test(token) && SEPARATOR.test(token));
  return utilityTokens.length >= 2;
}

function calleeName(call) {
  const { callee } = call;
  if (callee.type === "Identifier") return callee.name;
  if (callee.type === "MemberExpression" && callee.property.type === "Identifier") return callee.property.name;
  return null;
}

/**
 * Where a node sits: "class" (className/class value or cn-like argument), "style" (a value in a
 * style object), or null. Walks up through the expression wrappers that can carry a class string
 * and stops at anything else, so a string passed to an unrelated call is not a class.
 */
function contextOf(node) {
  let child = node;
  let parent = node.parent;
  while (parent) {
    if (parent.type === "JSXAttribute") {
      const name = parent.name?.name;
      if (CLASS_ATTRIBUTES.has(name)) return "class";
      if (name === STYLE_ATTRIBUTE) return "style";
      return null;
    }
    if (parent.type === "CallExpression") {
      const name = calleeName(parent);
      return name && CLASS_FUNCTIONS.has(name) && parent.arguments.includes(child) ? "class" : null;
    }
    if (parent.type === "Property") {
      if (parent.value !== child) return null;
    } else if (!PASS_THROUGH.has(parent.type)) {
      return null;
    }
    child = parent;
    parent = parent.parent;
  }
  return null;
}

/** True when a style property holds a raw value this rule reports. */
function isRawStyleValue(key, value) {
  if (key === "color") return typeof value === "string" && STYLE_TEXT_COLOUR.test(value.trim());
  if (/Radius$/.test(key)) return isRawRadiusValue(String(value));
  if (key === "boxShadow") return typeof value === "string" && isRawShadowValue(value);
  return false;
}

/** The static key name of an object property, or null when computed. */
function propertyKey(node) {
  if (node.computed) return null;
  if (node.key.type === "Identifier") return node.key.name;
  if (node.key.type === "Literal") return String(node.key.value);
  return null;
}

/** @type {import("eslint").Rule.RuleModule} */
const rule = {
  meta: {
    type: "problem",
    docs: {
      description: "Disallow raw radius, shadow, palette, white/black, hex, rgb and brand-as-text values in class strings and style values.",
    },
    schema: [],
    messages: {
      rawDesign: MESSAGE,
      missingReason: `${ALLOW_RAW_MARKER} needs a one-line reason after the marker.`,
    },
  },
  create(context) {
    const lines = context.sourceCode.lines;

    const allowed = lineNumber => {
      if (markerReason(lines[lineNumber - 1] ?? "")) return true;
      return lineNumber > 1 && Boolean(markerReason(lines[lineNumber - 2] ?? ""));
    };

    const reportLine = (lineNumber, count) => {
      if (allowed(lineNumber)) return;
      for (let index = 0; index < count; index += 1) {
        context.report({ loc: { line: lineNumber, column: 0 }, messageId: "rawDesign" });
      }
    };

    const check = (node, text) => {
      const where = contextOf(node);
      if (where === null && !isClassLikeText(text)) return;
      const startLine = node.loc.start.line;
      text.split("\n").forEach((segment, offset) => {
        const hits = RAW_DESIGN_CLASS_PATTERNS.filter(pattern => pattern.test(segment)).length;
        if (hits > 0) reportLine(startLine + offset, hits);
      });
    };

    return {
      Literal(node) {
        if (typeof node.value === "string") check(node, node.value);
      },
      TemplateElement(node) {
        check(node, node.value.raw);
      },
      Property(node) {
        if (node.parent?.type !== "ObjectExpression" || node.value.type !== "Literal") return;
        const key = propertyKey(node);
        if (key === null || contextOf(node.value) !== "style") return;
        if (isRawStyleValue(key, node.value.value)) reportLine(node.loc.start.line, 1);
      },
      "Program:exit"() {
        lines.forEach((line, index) => {
          if (!line.includes(ALLOW_RAW_MARKER)) return;
          if (!markerReason(line)) {
            context.report({ loc: { line: index + 1, column: 0 }, messageId: "missingReason" });
          }
        });
      },
    };
  },
};

/** @type {import("eslint").ESLint.Plugin} */
const plugin = {
  meta: { name: "design", version: "1.0.0" },
  rules: { "no-raw-design-classes": rule },
};

export default plugin;
