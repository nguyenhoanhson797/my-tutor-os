/**
 * Theme validator. This is the security boundary between theme JSON and CSS:
 *  - colours are parsed, never copied as text (only the exact accepted syntax
 *    survives into CSS),
 *  - lengths, opacities and stops are bounded numbers,
 *  - shadows, gradients and patterns are structured data,
 *  - fonts come from the allow-list in theme-format.mjs,
 *  - unknown keys are rejected at every level.
 *
 * The result is a freshly built object: input objects are never spread or
 * returned, so hostile prototype keys cannot survive into the resolved theme.
 * Plain ESM, dependency-free.
 */

import {
  BORDER_ROLES,
  BOUNDS,
  FONT_FAMILIES,
  GRADIENT_ROLES,
  MAX_GRADIENT_STOPS,
  MAX_SHADOW_LAYERS,
  MIN_GRADIENT_STOPS,
  OPTIONAL_RADIUS_ROLES,
  OPTIONAL_SHADOW_ROLES,
  PATTERN_KINDS,
  RADIUS_ROLES,
  ROLE_NAMES,
  SCALE_BOUNDS,
  SCALE_DEFAULTS,
  SHADOW_ROLES,
  THEME_SCHEMA_VERSION,
} from "./theme-format.mjs";

const UNSIGNED = String.raw`(\d+(?:\.\d+)?|\.\d+)`;
const SIGNED = String.raw`([+-]?(?:\d+(?:\.\d+)?|\.\d+))`;
// Only ASCII space and tab are whitespace here. \s would also match U+00A0 and
// other Unicode spaces, which CSS does not treat as whitespace.
const WS = String.raw`[ \t]*`;
const WS1 = String.raw`[ \t]+`;
const HEX_RE = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const RGB_RE = new RegExp(
  String.raw`^rgb\(${WS}${UNSIGNED}${WS},${WS}${UNSIGNED}${WS},${WS}${UNSIGNED}${WS}\)$`,
  "i",
);
const RGBA_RE = new RegExp(
  String.raw`^rgba\(${WS}${UNSIGNED}${WS},${WS}${UNSIGNED}${WS},${WS}${UNSIGNED}${WS},${WS}${UNSIGNED}${WS}\)$`,
  "i",
);
// Groups: 1 lightness, 2 "%" marker, 3 chroma, 4 hue, 5 alpha (optional).
const OKLCH_RE = new RegExp(
  String.raw`^oklch\(${WS}${UNSIGNED}(%?)${WS1}${UNSIGNED}${WS1}${SIGNED}(?:${WS}\/${WS}${UNSIGNED})?${WS}\)$`,
  "i",
);
const ID_RE = /^[a-z][a-z0-9-]{1,31}$/;
/**
 * Names every plain object inherits, plus `prototype`. Accepted as keys by the
 * id grammar, but a registry lookup by one of them would hit the prototype.
 */
const INHERITED_ID_NAMES = new Set([...Object.getOwnPropertyNames(Object.prototype), "prototype"]);

const WHITE = Object.freeze({ r: 255, g: 255, b: 255, a: 1 });

/**
 * WCAG contrast pairs. Each mode (light, and dark when present) must meet
 * every pair. Role names refer to keys of ROLE_NAMES.
 */
export const CONTRAST_PAIRS = Object.freeze([
  { fg: "text", bg: "canvas", min: 4.5, role: "body text on canvas" },
  { fg: "text", bg: "surface", min: 4.5, role: "body text on card" },
  { fg: "textMuted", bg: "canvas", min: 4.5, role: "secondary text on canvas" },
  { fg: "textMuted", bg: "surface", min: 4.5, role: "secondary text on card" },
  { fg: "textSubtle", bg: "surface", min: 4.5, role: "subtle text on card" },
  { fg: "brandForeground", bg: "brand", min: 4.5, role: "label on primary button" },
  { fg: "brandText", bg: "surface", min: 4.5, role: "link on card" },
  { fg: "brandText", bg: "canvas", min: 4.5, role: "link on canvas" },
  { fg: "brandForeground", bg: "brandStrong", min: 4.5, role: "label on strong brand" },
  { fg: "brandSoftForeground", bg: "brandSoft", min: 4.5, role: "active nav label" },
  // Muted and body text on the tints the shell puts it on: the brand-soft aside (inactive nav,
  // section labels), the neutral container (bg-secondary, bg-muted) and the accent chip.
  { fg: "textMuted", bg: "brandSoft", min: 4.5, role: "secondary text on brand-soft aside" },
  { fg: "text", bg: "brandSoft", min: 4.5, role: "body text on brand-soft" },
  { fg: "textMuted", bg: "surfaceSubtle", min: 4.5, role: "secondary text on subtle surface" },
  { fg: "textMuted", bg: "surfaceMuted", min: 4.5, role: "secondary text on muted surface" },
  { fg: "text", bg: "surfaceSubtle", min: 4.5, role: "body text on subtle surface" },
  { fg: "text", bg: "surfaceMuted", min: 4.5, role: "body text on muted surface" },
  { fg: "inkForeground", bg: "ink", min: 4.5, role: "label on ink button" },
  { fg: "textInverse", bg: "surfaceInverse", min: 4.5, role: "inverse text" },
  { fg: "successSoftForeground", bg: "successSoft", min: 4.5, role: "success chip" },
  { fg: "warningSoftForeground", bg: "warningSoft", min: 4.5, role: "warning chip" },
  { fg: "dangerSoftForeground", bg: "dangerSoft", min: 4.5, role: "danger chip" },
  { fg: "infoSoftForeground", bg: "infoSoft", min: 4.5, role: "info chip" },
  { fg: "violetSoftForeground", bg: "violetSoft", min: 4.5, role: "violet chip" },
  { fg: "tealSoftForeground", bg: "tealSoft", min: 4.5, role: "teal chip" },
  { fg: "roseSoftForeground", bg: "roseSoft", min: 4.5, role: "rose chip" },
  // Status roles are also text: on the canvas, on a card, and on their own soft tint.
  { fg: "success", bg: "canvas", min: 4.5, role: "success text on canvas" },
  { fg: "success", bg: "surface", min: 4.5, role: "success text on card" },
  { fg: "success", bg: "successSoft", min: 4.5, role: "success text on soft tint" },
  { fg: "danger", bg: "canvas", min: 4.5, role: "danger text on canvas" },
  { fg: "danger", bg: "surface", min: 4.5, role: "danger text on card" },
  { fg: "danger", bg: "dangerSoft", min: 4.5, role: "danger text on soft tint" },
  { fg: "warning", bg: "canvas", min: 4.5, role: "warning text on canvas" },
  { fg: "warning", bg: "surface", min: 4.5, role: "warning text on card" },
  { fg: "warning", bg: "warningSoft", min: 4.5, role: "warning text on soft tint" },
  { fg: "info", bg: "canvas", min: 4.5, role: "info text on canvas" },
  { fg: "info", bg: "surface", min: 4.5, role: "info text on card" },
  { fg: "info", bg: "infoSoft", min: 4.5, role: "info text on soft tint" },
  { fg: "violet", bg: "canvas", min: 4.5, role: "violet text on canvas" },
  { fg: "violet", bg: "surface", min: 4.5, role: "violet text on card" },
  { fg: "violet", bg: "violetSoft", min: 4.5, role: "violet text on soft tint" },
  // Solid fills: a label or text on the fill needs 4.5:1; an icon-only glyph needs 3:1.
  { fg: "successForeground", bg: "success", min: 4.5, role: "label on success fill" },
  { fg: "dangerForeground", bg: "danger", min: 4.5, role: "label on danger fill" },
  { fg: "tealForeground", bg: "teal", min: 4.5, role: "label on teal fill" },
  { fg: "violetForeground", bg: "violet", min: 4.5, role: "label on violet fill" },
  { fg: "roseForeground", bg: "rose", min: 3, role: "glyph on rose fill" },
  { fg: "starForeground", bg: "star", min: 3, role: "glyph on star fill" },
  { fg: "textMutedForeground", bg: "textMuted", min: 3, role: "glyph on neutral fill" },
  { fg: "star", bg: "surface", min: 3, role: "star icon" },
  { fg: "focusRing", bg: "canvas", min: 3, role: "focus ring on canvas" },
  { fg: "focusRing", bg: "surface", min: 3, role: "focus ring on card" },
  // Glyph roles: teal, rose, violet and star are icon colours, never text. These 3:1 pairs keep
  // a glyph drawn on the page, a card or the subtle surface visible in every theme and mode.
  // Glyphs on the tinted surfaces are not gated; DESIGN_SYSTEM.md lists the text-on-tint cases.
  { fg: "teal", bg: "canvas", min: 3, role: "teal glyph on canvas" },
  { fg: "teal", bg: "surface", min: 3, role: "teal glyph on card" },
  { fg: "teal", bg: "surfaceSubtle", min: 3, role: "teal glyph on subtle surface" },
  { fg: "rose", bg: "canvas", min: 3, role: "rose glyph on canvas" },
  { fg: "rose", bg: "surface", min: 3, role: "rose glyph on card" },
  { fg: "rose", bg: "surfaceSubtle", min: 3, role: "rose glyph on subtle surface" },
  { fg: "violet", bg: "canvas", min: 3, role: "violet glyph on canvas" },
  { fg: "violet", bg: "surface", min: 3, role: "violet glyph on card" },
  { fg: "violet", bg: "surfaceSubtle", min: 3, role: "violet glyph on subtle surface" },
  { fg: "star", bg: "canvas", min: 3, role: "star glyph on canvas" },
  { fg: "star", bg: "surfaceSubtle", min: 3, role: "star glyph on subtle surface" },
  // Gradient pairs: the foreground is checked against every sampled point of the named gradient
  // (gradientSamples) in the same mode, so the worst point must pass.
  { kind: "gradient", fg: "heroForeground", gradient: "hero", min: 4.5, role: "hero title on hero gradient" },
  { kind: "gradient", fg: "heroMutedForeground", gradient: "hero", min: 4.5, role: "hero subtitle on hero gradient" },
  { kind: "gradient", fg: "heroAccent", gradient: "hero", min: 4.5, role: "hero eyebrow on hero gradient" },
  { kind: "gradient", fg: "brandForeground", gradient: "brand", min: 4.5, role: "label on brand gradient" },
]);

function parseHex(hex) {
  let body = hex.slice(1);
  if (body.length === 3) body = body.split("").map(digit => digit + digit).join("");
  return {
    r: parseInt(body.slice(0, 2), 16),
    g: parseInt(body.slice(2, 4), 16),
    b: parseInt(body.slice(4, 6), 16),
    a: body.length === 8 ? parseInt(body.slice(6, 8), 16) / 255 : 1,
  };
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function gammaEncode(linear) {
  return linear <= 0.0031308 ? 12.92 * linear : 1.055 * linear ** (1 / 2.4) - 0.055;
}

/** OKLCH -> sRGB (Björn Ottosson's OKLab matrices), clipped to gamut, 0..255. */
function oklchToRgb(lightness, chroma, hue) {
  const radians = (hue * Math.PI) / 180;
  const a = chroma * Math.cos(radians);
  const b = chroma * Math.sin(radians);
  const lPrime = lightness + 0.3963377774 * a + 0.2158037573 * b;
  const mPrime = lightness - 0.1055613458 * a - 0.0638541728 * b;
  const sPrime = lightness - 0.0894841775 * a - 1.291485548 * b;
  const l = lPrime ** 3;
  const m = mPrime ** 3;
  const s = sPrime ** 3;
  const linear = [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
  return linear.map(channel => clamp(gammaEncode(clamp(channel, 0, 1)) * 255, 0, 255));
}

/**
 * Parses the only colour syntaxes a theme may use: #rgb, #rrggbb, #rrggbbaa,
 * rgb(n, n, n), rgba(n, n, n, a), oklch(L C H) and oklch(L C H / a) where L may
 * be a percentage. Anything else (named colours, url(), var(), escapes, stray
 * punctuation) returns null.
 *
 * @param {string} value
 * @returns {{ r: number, g: number, b: number, a: number } | null}
 */
export function parseColor(value) {
  if (typeof value !== "string") return null;
  if (HEX_RE.test(value)) return parseHex(value);

  const finite = colour => (Object.values(colour).every(Number.isFinite) ? colour : null);

  let match = RGB_RE.exec(value);
  if (match) {
    const [r, g, b] = [match[1], match[2], match[3]].map(Number);
    if (r > 255 || g > 255 || b > 255) return null;
    return finite({ r, g, b, a: 1 });
  }

  match = RGBA_RE.exec(value);
  if (match) {
    const [r, g, b, a] = [match[1], match[2], match[3], match[4]].map(Number);
    if (r > 255 || g > 255 || b > 255 || a > 1) return null;
    return finite({ r, g, b, a });
  }

  match = OKLCH_RE.exec(value);
  if (match) {
    // Long digit runs overflow to Infinity; a non-finite hue would make cos/sin
    // NaN, so every numeric input must be finite before any conversion.
    const lightness = Number(match[1]) / (match[2] ? 100 : 1);
    const chroma = Number(match[3]);
    const hue = Number(match[4]);
    const alpha = match[5] === undefined ? 1 : Number(match[5]);
    if (!Number.isFinite(hue) || !Number.isFinite(lightness) || !Number.isFinite(chroma)) return null;
    if (lightness > 1 || chroma > 1 || alpha > 1) return null;
    const [r, g, b] = oklchToRgb(lightness, chroma, hue);
    return finite({ r, g, b, a: alpha });
  }

  return null;
}

function composite(top, bottom) {
  return {
    r: top.r * top.a + bottom.r * (1 - top.a),
    g: top.g * top.a + bottom.g * (1 - top.a),
    b: top.b * top.a + bottom.b * (1 - top.a),
    a: 1,
  };
}

function relativeLuminance({ r, g, b }) {
  const linear = channel => {
    const scaled = channel / 255;
    return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * linear(r) + 0.7152 * linear(g) + 0.0722 * linear(b);
}

/**
 * WCAG contrast ratio between two colours. Alpha in `fg` is composited over
 * `bg`; a translucent `bg` is composited over white first. Throws TypeError for
 * unsupported colour syntax (validated input never reaches that path).
 *
 * @param {string} fg
 * @param {string} bg
 * @returns {number}
 */
export function contrastRatio(fg, bg) {
  const background = parseColor(bg);
  const foreground = parseColor(fg);
  if (!background || !foreground) {
    throw new TypeError(`contrastRatio: unsupported colour "${String(fg)}" on "${String(bg)}"`);
  }
  const opaqueBackground = background.a < 1 ? composite(background, WHITE) : background;
  const opaqueForeground = composite(foreground, opaqueBackground);
  const lighter = Math.max(relativeLuminance(opaqueForeground), relativeLuminance(opaqueBackground));
  const darker = Math.min(relativeLuminance(opaqueForeground), relativeLuminance(opaqueBackground));
  return (lighter + 0.05) / (darker + 0.05);
}

/** Interpolated points per gradient, at evenly spaced positions between the first and last stop. */
const GRADIENT_INTERPOLATED_POINTS = 9;

function interpolateStops(stops, at) {
  if (at <= stops[0].at) return stops[0].colour;
  const last = stops[stops.length - 1];
  if (at >= last.at) return last.colour;
  for (let index = 0; index < stops.length - 1; index += 1) {
    const from = stops[index];
    const to = stops[index + 1];
    if (at >= from.at && at <= to.at) {
      const t = to.at === from.at ? 0 : (at - from.at) / (to.at - from.at);
      const mix = (a, b) => a + (b - a) * t;
      return {
        r: mix(from.colour.r, to.colour.r),
        g: mix(from.colour.g, to.colour.g),
        b: mix(from.colour.b, to.colour.b),
        a: mix(from.colour.a, to.colour.a),
      };
    }
  }
  return last.colour;
}

/**
 * The colours a gradient paints: every stop, and 9 evenly spaced positions in
 * between, interpolated in sRGB. Returns null when a stop colour is unsupported.
 *
 * @param {{ stops: { color: string, at: number }[] }} gradient
 * @returns {{ r: number, g: number, b: number, a: number }[] | null}
 */
export function gradientSamples(gradient) {
  const stops = gradient.stops.map(stop => ({ at: stop.at, colour: parseColor(stop.color) }));
  if (stops.some(stop => stop.colour === null)) return null;
  const samples = stops.map(stop => stop.colour);
  for (let step = 1; step <= GRADIENT_INTERPOLATED_POINTS; step += 1) {
    samples.push(interpolateStops(stops, (step * 100) / (GRADIENT_INTERPOLATED_POINTS + 1)));
  }
  return samples;
}

/**
 * The lowest contrast of `fg` over every sampled point of `gradient`, or null
 * when either colour is unsupported.
 *
 * @param {string} fg
 * @param {{ stops: { color: string, at: number }[] }} gradient
 * @returns {number | null}
 */
export function worstGradientContrast(fg, gradient) {
  const samples = gradientSamples(gradient);
  if (!samples || !parseColor(fg)) return null;
  const rounded = channel => Math.round(channel * 1000) / 1000;
  return Math.min(
    ...samples.map(({ r, g, b, a }) =>
      contrastRatio(fg, `rgba(${rounded(r)}, ${rounded(g)}, ${rounded(b)}, ${rounded(a)})`),
    ),
  );
}

const TOP_KEYS = [
  "schemaVersion",
  "id",
  "label",
  "description",
  "extends",
  "roles",
  "gradients",
  "dark",
  "fonts",
  "scale",
  "shape",
];
const FONT_SLOTS = ["display", "body", "reading"];
const SHAPE_KEYS = ["radius", "border", "shadow", "controlLift", "pagePattern"];
const LAYER_KEYS = ["x", "y", "blur", "spread", "role", "color", "opacity"];
const GRADIENT_KEYS = ["angle", "stops"];
const STOP_KEYS = ["color", "at"];
const PATTERN_KEYS = ["kind", "role", "opacity", "size"];
const DARK_KEYS = ["roles", "gradients"];
const BORDER_KEYS = ["width", "role"];
// Only the control border has a filled edge: the colour a filled control takes
// instead of its own fill. Absent, a filled control keeps its fill colour.
const CONTROL_BORDER_KEYS = [...BORDER_KEYS, "filledRole"];

function hasOwn(object, key) {
  return Object.hasOwn(object, key);
}

function own(object, key) {
  return Object.hasOwn(object, key) ? object[key] : undefined;
}

function isObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function childPath(path, key) {
  return path ? `${path}.${key}` : key;
}

function checkKeys(object, path, allowed, errors) {
  for (const key of Object.keys(object)) {
    if (!allowed.includes(key)) errors.push(`${childPath(path, key)}: unknown key`);
  }
}

function numberIn(value, [min, max], path, errors) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max) {
    errors.push(`${path}: must be a number from ${min} to ${max}`);
    return undefined;
  }
  return value;
}

function colorValue(value, path, errors) {
  if (typeof value === "string" && parseColor(value)) return value;
  errors.push(`${path}: must be a colour (#rgb, #rrggbb, #rrggbbaa, rgb(), rgba() or oklch())`);
  return undefined;
}

function roleName(value, path, errors) {
  if (typeof value === "string" && ROLE_NAMES.includes(value)) return value;
  errors.push(`${path}: must name a semantic role`);
  return undefined;
}

function copyGradient(gradient) {
  return {
    angle: gradient.angle,
    stops: gradient.stops.map(stop => ({ color: stop.color, at: stop.at })),
  };
}

function copyLayer(layer) {
  const copy = { x: layer.x, y: layer.y, blur: layer.blur, spread: layer.spread ?? 0 };
  if (layer.role !== undefined) copy.role = layer.role;
  if (layer.color !== undefined) copy.color = layer.color;
  if (layer.opacity !== undefined) copy.opacity = layer.opacity;
  return copy;
}

/**
 * Resolves a roles object over `baseRoles`. With `explicit`, every role must be
 * given: a root dark set may not borrow the light value for an omitted role.
 */
function resolveRoles(input, baseRoles, path, errors, explicit = false) {
  const roles = {};
  for (const name of ROLE_NAMES) roles[name] = baseRoles[name];
  if (input !== undefined) {
    if (!isObject(input)) {
      errors.push(`${path}: must be an object`);
    } else {
      checkKeys(input, path, ROLE_NAMES, errors);
      for (const name of ROLE_NAMES) {
        if (!hasOwn(input, name)) continue;
        const value = colorValue(input[name], childPath(path, name), errors);
        if (value !== undefined) roles[name] = value;
      }
    }
  }
  // A non-object roles value has already reported "must be an object"; no per-role noise.
  const shapeRejected = input !== undefined && !isObject(input);
  for (const name of ROLE_NAMES) {
    // A value that was given but rejected has already reported its own error.
    const given = isObject(input) && hasOwn(input, name);
    const absent = explicit
      ? !given && !shapeRejected
      : typeof roles[name] !== "string" && !given;
    if (absent) errors.push(`${childPath(path, name)}: missing`);
  }
  return roles;
}

function resolveGradient(input, base, path, errors, explicit = false) {
  if (!isObject(input)) {
    errors.push(`${path}: must be an object`);
    return copyGradient(base);
  }
  checkKeys(input, path, GRADIENT_KEYS, errors);
  if (explicit) {
    if (!hasOwn(input, "angle")) errors.push(`${childPath(path, "angle")}: missing`);
    if (!hasOwn(input, "stops")) errors.push(`${childPath(path, "stops")}: missing`);
  }
  const angle = hasOwn(input, "angle")
    ? numberIn(input.angle, BOUNDS.gradientAngle, childPath(path, "angle"), errors) ?? base.angle
    : base.angle;
  let stops = base.stops.map(stop => ({ color: stop.color, at: stop.at }));
  if (hasOwn(input, "stops")) {
    const list = input.stops;
    if (!Array.isArray(list) || list.length < MIN_GRADIENT_STOPS || list.length > MAX_GRADIENT_STOPS) {
      errors.push(`${path}.stops: must be an array of ${MIN_GRADIENT_STOPS} to ${MAX_GRADIENT_STOPS} stops`);
    } else {
      const parsed = [];
      let previous = -Infinity;
      list.forEach((stop, index) => {
        const stopPath = `${path}.stops[${index}]`;
        if (!isObject(stop)) {
          errors.push(`${stopPath}: must be an object`);
          return;
        }
        checkKeys(stop, stopPath, STOP_KEYS, errors);
        const color = colorValue(own(stop, "color"), childPath(stopPath, "color"), errors);
        const at = numberIn(own(stop, "at"), BOUNDS.stopAt, childPath(stopPath, "at"), errors);
        if (at !== undefined && at < previous) errors.push(`${stopPath}.at: must not decrease`);
        if (at !== undefined) previous = at;
        if (color !== undefined && at !== undefined) parsed.push({ color, at });
      });
      if (parsed.length === list.length) stops = parsed;
    }
  }
  return { angle, stops };
}

function resolveGradients(input, baseGradients, path, errors, explicit = false) {
  const gradients = {};
  for (const name of GRADIENT_ROLES) gradients[name] = copyGradient(baseGradients[name]);
  if (input === undefined) {
    if (explicit) for (const name of GRADIENT_ROLES) errors.push(`${childPath(path, name)}: missing`);
    return gradients;
  }
  if (!isObject(input)) {
    errors.push(`${path}: must be an object`);
    return gradients;
  }
  checkKeys(input, path, GRADIENT_ROLES, errors);
  for (const name of GRADIENT_ROLES) {
    if (hasOwn(input, name)) {
      gradients[name] = resolveGradient(input[name], baseGradients[name], childPath(path, name), errors, explicit);
    } else if (explicit) {
      errors.push(`${childPath(path, name)}: missing`);
    }
  }
  return gradients;
}

/**
 * The dark set. A root theme (no `extends`) must give every dark role and
 * gradient itself; an `extends` theme inherits what it leaves out.
 */
function resolveDark(input, base, lightRoles, lightGradients, errors, root) {
  const inherited = base.dark ? { roles: { ...base.dark.roles }, gradients: copyGradients(base.dark.gradients) } : null;
  if (input === undefined) return inherited;
  if (input === null) return null;
  if (!isObject(input)) {
    errors.push("dark: must be an object or null");
    return inherited;
  }
  checkKeys(input, "dark", DARK_KEYS, errors);
  const baseRoles = base.dark ? base.dark.roles : lightRoles;
  const baseGradients = base.dark ? base.dark.gradients : lightGradients;
  return {
    roles: resolveRoles(own(input, "roles"), baseRoles, "dark.roles", errors, root),
    gradients: resolveGradients(own(input, "gradients"), baseGradients, "dark.gradients", errors, root),
  };
}

function copyGradients(gradients) {
  const copy = {};
  for (const name of GRADIENT_ROLES) copy[name] = copyGradient(gradients[name]);
  return copy;
}

function resolveFonts(input, baseFonts, errors) {
  const fonts = { display: baseFonts.display, body: baseFonts.body, reading: baseFonts.reading };
  if (input === undefined) return fonts;
  if (!isObject(input)) {
    errors.push("fonts: must be an object");
    return fonts;
  }
  checkKeys(input, "fonts", FONT_SLOTS, errors);
  for (const slot of FONT_SLOTS) {
    if (!hasOwn(input, slot)) continue;
    const family = input[slot];
    if (typeof family === "string" && hasOwn(FONT_FAMILIES, family)) {
      fonts[slot] = family;
    } else {
      errors.push(`fonts.${slot}: must be one of ${Object.keys(FONT_FAMILIES).join(", ")}`);
    }
  }
  return fonts;
}

function resolveRadius(input, base, errors) {
  const radius = { ...base };
  if (!isObject(input)) {
    errors.push("shape.radius: must be an object");
    return radius;
  }
  const allowed = [...RADIUS_ROLES, ...OPTIONAL_RADIUS_ROLES];
  checkKeys(input, "shape.radius", allowed, errors);
  for (const key of allowed) {
    if (hasOwn(input, key)) {
      radius[key] = numberIn(input[key], BOUNDS.radius, `shape.radius.${key}`, errors) ?? base[key];
    }
  }
  return radius;
}

/** Scale groups and their keys, in output order. The bounds live in SCALE_BOUNDS. */
const SCALE_GROUPS = Object.freeze(["control", "pad", "gap", "type"]);

/**
 * Resolves the optional `scale` block against the base theme's scale. Every value is a bounded
 * number, unknown keys are rejected, and the three control heights must stay in order.
 */
function resolveScale(input, base, errors) {
  const scale = { spaceUnit: base.spaceUnit };
  for (const group of SCALE_GROUPS) scale[group] = { ...base[group] };
  if (input === undefined) return scale;
  if (!isObject(input)) {
    errors.push("scale: must be an object");
    return scale;
  }
  checkKeys(input, "scale", ["spaceUnit", ...SCALE_GROUPS], errors);
  if (hasOwn(input, "spaceUnit")) {
    scale.spaceUnit = numberIn(input.spaceUnit, SCALE_BOUNDS.spaceUnit, "scale.spaceUnit", errors) ?? base.spaceUnit;
  }
  for (const group of SCALE_GROUPS) {
    if (!hasOwn(input, group)) continue;
    const value = input[group];
    const path = `scale.${group}`;
    if (!isObject(value)) {
      errors.push(`${path}: must be an object`);
      continue;
    }
    checkKeys(value, path, Object.keys(SCALE_BOUNDS[group]), errors);
    for (const key of Object.keys(SCALE_BOUNDS[group])) {
      if (!hasOwn(value, key)) continue;
      scale[group][key] = numberIn(value[key], SCALE_BOUNDS[group][key], `${path}.${key}`, errors) ?? base[group][key];
    }
  }
  const { heightSm, height, heightLg } = scale.control;
  if (!(heightSm <= height && height <= heightLg)) {
    errors.push("scale.control: heightSm <= height <= heightLg is required");
  }
  return scale;
}

function resolveBorder(input, base, errors) {
  const border = { control: { ...base.control }, panel: { ...base.panel } };
  if (!isObject(input)) {
    errors.push("shape.border: must be an object");
    return border;
  }
  checkKeys(input, "shape.border", BORDER_ROLES, errors);
  for (const key of BORDER_ROLES) {
    if (!hasOwn(input, key)) continue;
    const path = `shape.border.${key}`;
    const value = input[key];
    if (!isObject(value)) {
      errors.push(`${path}: must be an object`);
      continue;
    }
    checkKeys(value, path, key === "control" ? CONTROL_BORDER_KEYS : BORDER_KEYS, errors);
    const width = hasOwn(value, "width")
      ? numberIn(value.width, BOUNDS.borderWidth, `${path}.width`, errors)
      : undefined;
    const role = hasOwn(value, "role") ? roleName(value.role, `${path}.role`, errors) : undefined;
    const filledRole = hasOwn(value, "filledRole")
      ? roleName(value.filledRole, `${path}.filledRole`, errors)
      : undefined;
    border[key] = { width: width ?? base[key].width, role: role ?? base[key].role };
    const inheritedFilled = filledRole ?? base[key].filledRole;
    if (inheritedFilled !== undefined) border[key].filledRole = inheritedFilled;
  }
  return border;
}

function resolveLayer(input, path, errors) {
  if (!isObject(input)) {
    errors.push(`${path}: must be an object`);
    return null;
  }
  checkKeys(input, path, LAYER_KEYS, errors);
  const x = numberIn(own(input, "x"), BOUNDS.shadowOffsetX, childPath(path, "x"), errors);
  const y = numberIn(own(input, "y"), BOUNDS.shadowOffsetY, childPath(path, "y"), errors);
  const blur = numberIn(own(input, "blur"), BOUNDS.shadowBlur, childPath(path, "blur"), errors);
  const spread = hasOwn(input, "spread")
    ? numberIn(input.spread, BOUNDS.shadowSpread, childPath(path, "spread"), errors)
    : 0;
  const hasRole = hasOwn(input, "role");
  const hasColor = hasOwn(input, "color");
  if (hasRole === hasColor) {
    errors.push(`${path}: exactly one of role or color is required`);
    return null;
  }
  const layer = { x, y, blur, spread };
  if (hasRole) {
    const role = roleName(input.role, childPath(path, "role"), errors);
    if (hasOwn(input, "opacity")) {
      layer.opacity = numberIn(input.opacity, BOUNDS.opacity, childPath(path, "opacity"), errors);
    }
    layer.role = role;
  } else {
    layer.color = colorValue(input.color, childPath(path, "color"), errors);
    if (hasOwn(input, "opacity")) errors.push(`${path}.opacity: only applies to role layers`);
  }
  if ([x, y, blur, spread].includes(undefined)) return null;
  if (hasRole ? layer.role === undefined : layer.color === undefined) return null;
  if (layer.opacity === undefined) delete layer.opacity;
  return layer;
}

function resolveLayers(input, path, errors) {
  if (!Array.isArray(input) || input.length > MAX_SHADOW_LAYERS) {
    errors.push(`${path}: must be an array of 0 to ${MAX_SHADOW_LAYERS} layers`);
    return [];
  }
  const layers = [];
  input.forEach((layer, index) => {
    const resolved = resolveLayer(layer, `${path}[${index}]`, errors);
    if (resolved) layers.push(resolved);
  });
  return layers;
}

function resolveShadow(input, base, errors) {
  const shadow = {};
  const allowed = [...SHADOW_ROLES, ...OPTIONAL_SHADOW_ROLES];
  for (const role of SHADOW_ROLES) shadow[role] = base[role].map(copyLayer);
  for (const role of OPTIONAL_SHADOW_ROLES) {
    if (base[role] !== undefined) shadow[role] = base[role].map(copyLayer);
  }
  if (input !== undefined && !isObject(input)) {
    errors.push("shape.shadow: must be an object");
  } else if (input !== undefined) {
    checkKeys(input, "shape.shadow", allowed, errors);
    for (const role of allowed) {
      if (hasOwn(input, role)) shadow[role] = resolveLayers(input[role], `shape.shadow.${role}`, errors);
    }
  }
  // Neither the theme nor its base names a field shadow: fields draw with the control shadow.
  shadow.field ??= shadow.control.map(copyLayer);
  return shadow;
}

function resolvePagePattern(input, base, errors) {
  if (!isObject(input)) {
    errors.push("shape.pagePattern: must be an object");
    return { ...base };
  }
  checkKeys(input, "shape.pagePattern", PATTERN_KEYS, errors);
  let kind = base.kind;
  if (hasOwn(input, "kind")) {
    if (PATTERN_KINDS.includes(input.kind)) kind = input.kind;
    else errors.push(`shape.pagePattern.kind: must be one of ${PATTERN_KINDS.join(", ")}`);
  }
  const role = hasOwn(input, "role")
    ? roleName(input.role, "shape.pagePattern.role", errors)
    : base.role;
  const opacity = hasOwn(input, "opacity")
    ? numberIn(input.opacity, BOUNDS.opacity, "shape.pagePattern.opacity", errors) ?? base.opacity
    : base.opacity;
  const size = hasOwn(input, "size")
    ? numberIn(input.size, BOUNDS.patternSize, "shape.pagePattern.size", errors) ?? base.size
    : base.size;
  if (kind === "none") return { kind: "none" };
  if (role === undefined || opacity === undefined || size === undefined) {
    errors.push("shape.pagePattern: grid and dots need role, opacity and size");
  }
  return { kind, role, opacity, size };
}

function resolveShape(input, base, errors) {
  const shape = {
    radius: { ...base.radius },
    border: { control: { ...base.border.control }, panel: { ...base.border.panel } },
    shadow: resolveShadow(undefined, base.shadow, errors),
    controlLift: base.controlLift,
    pagePattern: { ...base.pagePattern },
  };
  if (input === undefined) return withNavRadius(shape);
  if (!isObject(input)) {
    errors.push("shape: must be an object");
    return withNavRadius(shape);
  }
  checkKeys(input, "shape", SHAPE_KEYS, errors);
  if (hasOwn(input, "radius")) shape.radius = resolveRadius(input.radius, base.radius, errors);
  if (hasOwn(input, "border")) shape.border = resolveBorder(input.border, base.border, errors);
  if (hasOwn(input, "shadow")) shape.shadow = resolveShadow(input.shadow, base.shadow, errors);
  if (hasOwn(input, "controlLift")) {
    shape.controlLift = numberIn(input.controlLift, BOUNDS.lift, "shape.controlLift", errors) ?? base.controlLift;
  }
  if (hasOwn(input, "pagePattern")) {
    shape.pagePattern = resolvePagePattern(input.pagePattern, base.pagePattern, errors);
  }
  return withNavRadius(shape);
}

/** `nav` is optional: a theme that names no nav radius draws nav items with its control radius. */
function withNavRadius(shape) {
  if (shape.radius.nav === undefined && typeof shape.radius.control === "number") {
    shape.radius.nav = shape.radius.control;
  }
  return shape;
}

function objectOr(value) {
  return isObject(value) ? value : {};
}

/**
 * Stands in for the base of a theme without `extends`. It only supplies
 * structure so resolution can run. Every value it would supply is reported
 * missing by requireRootFields or resolveRoles, so a theme built from it is
 * never returned without its own values.
 */
const EMPTY_SHADOWS = Object.freeze(
  Object.fromEntries(SHADOW_ROLES.map(role => [role, Object.freeze([])])),
);
const ROOT_BASE = Object.freeze({
  roles: Object.freeze({}),
  gradients: Object.freeze({
    hero: Object.freeze({ angle: 0, stops: Object.freeze([]) }),
    brand: Object.freeze({ angle: 0, stops: Object.freeze([]) }),
  }),
  dark: null,
  fonts: Object.freeze({}),
  // Optional in a theme file, so a root theme that names none gets today's values.
  scale: SCALE_DEFAULTS,
  shape: Object.freeze({
    radius: Object.freeze({}),
    border: Object.freeze({ control: Object.freeze({}), panel: Object.freeze({}) }),
    shadow: EMPTY_SHADOWS,
    controlLift: 0,
    pagePattern: Object.freeze({ kind: "none" }),
  }),
});

/**
 * A theme without `extends` inherits nothing, so it must spell out everything
 * that resolution would otherwise take from a base. Roles are reported by
 * resolveRoles; this reports the gradients, fonts and shape fields.
 */
function requireRootFields(input, errors) {
  const gradients = objectOr(own(input, "gradients"));
  for (const name of GRADIENT_ROLES) {
    const gradient = own(gradients, name);
    if (!isObject(gradient)) {
      errors.push(`gradients.${name}: missing`);
      continue;
    }
    if (!hasOwn(gradient, "angle")) errors.push(`gradients.${name}.angle: missing`);
    if (!hasOwn(gradient, "stops")) errors.push(`gradients.${name}.stops: missing`);
  }

  const fonts = objectOr(own(input, "fonts"));
  for (const slot of FONT_SLOTS) {
    if (!hasOwn(fonts, slot)) errors.push(`fonts.${slot}: missing`);
  }

  const shape = objectOr(own(input, "shape"));
  const radius = objectOr(own(shape, "radius"));
  for (const key of RADIUS_ROLES) {
    if (!hasOwn(radius, key)) errors.push(`shape.radius.${key}: missing`);
  }
  const border = objectOr(own(shape, "border"));
  for (const key of BORDER_ROLES) {
    if (!hasOwn(border, key)) {
      errors.push(`shape.border.${key}: missing`);
      continue;
    }
    const spec = own(border, key);
    if (!isObject(spec)) continue; // resolveBorder already reports "must be an object"
    if (!hasOwn(spec, "width")) errors.push(`shape.border.${key}.width: missing`);
    if (!hasOwn(spec, "role")) errors.push(`shape.border.${key}.role: missing`);
  }
  const shadow = objectOr(own(shape, "shadow"));
  for (const role of SHADOW_ROLES) {
    if (!hasOwn(shadow, role)) errors.push(`shape.shadow.${role}: missing`);
  }
  if (!hasOwn(shape, "controlLift")) errors.push("shape.controlLift: missing");
  if (!hasOwn(shape, "pagePattern")) errors.push("shape.pagePattern: missing");
}

/**
 * Validates a theme definition and resolves it against a built-in base. A theme
 * without `extends` is a root theme and must be complete (see requireRootFields).
 *
 * @param {unknown} input theme JSON (untrusted)
 * @param {{ builtins: Record<string, import("./theme-format.mjs").ResolvedTheme>, reservedIds?: string[] }} options
 * @returns {{ ok: true, theme: import("./theme-format.mjs").ResolvedTheme } | { ok: false, errors: string[] }}
 */
export function validateTheme(input, options) {
  if (!options || !isObject(options.builtins)) {
    throw new TypeError("validateTheme: options.builtins is required");
  }
  const builtins = options.builtins;
  const reserved = new Set(Array.isArray(options.reservedIds) ? options.reservedIds : []);
  const errors = [];

  if (!isObject(input)) return { ok: false, errors: ["theme: must be a JSON object"] };
  checkKeys(input, "", TOP_KEYS, errors);

  if (own(input, "schemaVersion") !== THEME_SCHEMA_VERSION) {
    errors.push(`schemaVersion: must be ${THEME_SCHEMA_VERSION}`);
  }

  const id = own(input, "id");
  if (typeof id === "string" && INHERITED_ID_NAMES.has(id)) {
    errors.push(`id: "${id}" is an inherited object property name and cannot be a theme id`);
  } else if (typeof id !== "string" || !ID_RE.test(id)) {
    errors.push("id: must be 2 to 32 characters: a-z, 0-9 or hyphen, starting with a letter");
  } else if (hasOwn(builtins, id) || reserved.has(id)) {
    errors.push(`id: "${id}" is reserved`);
  }

  const label = own(input, "label");
  if (typeof label !== "string" || label.trim() === "" || label.length > 40) {
    errors.push("label: must be 1 to 40 characters");
  }

  const description = own(input, "description");
  if (typeof description !== "string" || description.length > 200) {
    errors.push("description: must be a string of at most 200 characters");
  }

  let base = ROOT_BASE;
  if (hasOwn(input, "extends")) {
    const extendsId = own(input, "extends");
    if (typeof extendsId !== "string" || !hasOwn(builtins, extendsId)) {
      errors.push("extends: must name a built-in theme");
      return { ok: false, errors };
    }
    base = builtins[extendsId];
  } else {
    requireRootFields(input, errors);
  }

  const roles = resolveRoles(own(input, "roles"), base.roles, "roles", errors);
  const gradients = resolveGradients(own(input, "gradients"), base.gradients, "gradients", errors);
  const dark = resolveDark(own(input, "dark"), base, roles, gradients, errors, base === ROOT_BASE);
  const fonts = resolveFonts(own(input, "fonts"), base.fonts, errors);
  // A base that predates the scale (a hand-built object) takes the stock values.
  const scale = resolveScale(own(input, "scale"), base.scale ?? SCALE_DEFAULTS, errors);
  const shape = resolveShape(own(input, "shape"), base.shape, errors);

  const modes = [{ prefix: "roles", gradientPrefix: "gradients", roles, gradients }];
  if (dark) {
    modes.push({ prefix: "dark.roles", gradientPrefix: "dark.gradients", roles: dark.roles, gradients: dark.gradients });
  }
  for (const mode of modes) {
    // A mode with a missing role or gradient already reports "missing". Its pairs would be
    // checked against borrowed light values, so skip them rather than repeat the failure.
    const reported = errors.some(
      error =>
        error.endsWith(": missing") &&
        (error.startsWith(`${mode.prefix}.`) || error.startsWith(`${mode.gradientPrefix}.`)),
    );
    if (reported || !ROLE_NAMES.every(name => typeof mode.roles[name] === "string")) continue;
    for (const pair of CONTRAST_PAIRS) {
      const fg = mode.roles[pair.fg];
      if (pair.kind === "gradient") {
        const worst = worstGradientContrast(fg, mode.gradients[pair.gradient]);
        // An unevaluable pair is an error, never a silent pass: NaN < min is false.
        if (worst === null) {
          errors.push(`${mode.prefix}: ${pair.role} cannot be checked, a colour is not supported`);
        } else if (!Number.isFinite(worst)) {
          errors.push(`${mode.prefix}: ${pair.role} contrast is not a finite number`);
        } else {
          // Owner sign-off 2026-11-09: Friendly keeps the mockup's #cc5cc5 hero
          // end stop. Its 36-48px title is large text (3:1); the small subtitle
          // and eyebrow remain below 4.5:1 on the light end by the same decision.
          const min =
            mode.prefix === "roles" && pair.gradient === "hero" && id === "friendly"
              ? 3
              : pair.min;
          if (worst < min) {
            errors.push(`${mode.prefix}: ${pair.role} is ${worst.toFixed(2)}:1, needs ${min}:1`);
          }
        }
        continue;
      }
      const bg = mode.roles[pair.bg];
      // An unevaluable pair is an error, never a silent pass: NaN < min is false.
      if (!parseColor(fg) || !parseColor(bg)) {
        errors.push(`${mode.prefix}: ${pair.role} cannot be checked, a colour is not supported`);
        continue;
      }
      const ratio = contrastRatio(fg, bg);
      if (!Number.isFinite(ratio)) {
        errors.push(`${mode.prefix}: ${pair.role} contrast is not a finite number`);
      } else if (ratio < pair.min) {
        errors.push(`${mode.prefix}: ${pair.role} is ${ratio.toFixed(2)}:1, needs ${pair.min}:1`);
      }
    }
  }

  if (errors.length > 0) return { ok: false, errors };
  return {
    ok: true,
    theme: {
      schemaVersion: THEME_SCHEMA_VERSION,
      id,
      label,
      description,
      roles,
      gradients,
      dark,
      fonts,
      scale,
      shape,
    },
  };
}
