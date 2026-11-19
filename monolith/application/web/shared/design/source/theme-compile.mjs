/**
 * Theme compiler: turns a validated ResolvedTheme (theme-validate.mjs) into CSS
 * custom properties, antd ThemeConfig objects and theme CSS blocks. Pure
 * functions, no IO, plain ESM, dependency-free.
 *
 * Every colour that reaches output is re-checked with parseColor, and every
 * theme id that reaches a selector is re-checked against the id grammar, so the
 * compiler stays safe even if it is handed an unvalidated object.
 */

import {
  BORDER_ROLES,
  FONT_FAMILIES,
  OPTIONAL_RADIUS_ROLES,
  PATTERN_KINDS,
  RADIUS_ROLES,
  SCALE_DEFAULTS,
  SEMANTIC_ROLES,
} from "./theme-format.mjs";
import { contrastRatio, parseColor } from "./theme-validate.mjs";

const ID_RE = /^[a-z][a-z0-9-]{1,31}$/;
const FORBIDDEN_CSS = [
  "url(",
  "@import",
  ";}",
  "</style",
  "expression(",
  "javascript:",
  "-moz-binding",
  "behavior:",
];

/**
 * Radius for the antd components MyTutorOS has always drawn at 12px: Button
 * (large), Table and Alert. No single shape role is 12, so they take the
 * midpoint of the chip and card roles. That is 12 for MyTutorOS and High
 * contrast (chip 8, card 16), so their output is unchanged; every other
 * built-in gets a value from its own shape.
 */
function antdLargeRadius(radius) {
  return (radius.chip + radius.card) / 2;
}

/** Shadow role -> CSS custom property. */
const SHADOW_VARS = Object.freeze({
  control: "--shadow-control",
  controlHover: "--shadow-control-hover",
  controlActive: "--shadow-control-active",
  card: "--shadow-card",
  raised: "--shadow-raised",
  popover: "--shadow-popover",
  filled: "--shadow-filled",
  field: "--shadow-field",
});

function hasOwn(object, key) {
  return Object.hasOwn(object, key);
}

/** Formats a number for CSS without exponent notation (values are bounded). */
function num(value) {
  return String(Number(value.toFixed(4)));
}

/** Lengths: 0 prints as `0`, anything else as `<n>px`. */
function length(value) {
  return value === 0 ? "0" : `${num(value)}px`;
}

function finite(value, name) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new TypeError(`theme compile: ${name} must be a finite number`);
  }
  return value;
}

/**
 * Spacing that follows the user's text size: px / 16 as rem, so the scale keeps the
 * stock Tailwind values (4px = 0.25rem) and grows with the browser's font size.
 */
function remLength(value, name) {
  finite(value, name);
  return value === 0 ? "0" : `${num(value / 16)}rem`;
}

/**
 * Scale variables: density, control sizes, semantic padding and gaps, and the weights
 * the typography roles read. A theme that carries no `scale` gets today's values.
 *
 * @param {object} theme ResolvedTheme
 * @returns {Record<string, string>}
 */
export function compileScaleVars(theme) {
  const scale = theme.scale ?? SCALE_DEFAULTS;
  const vars = {};
  vars["--space-unit"] = remLength(scale.spaceUnit, "scale.spaceUnit");
  vars["--control-height"] = length(finite(scale.control.height, "scale.control.height"));
  vars["--control-height-sm"] = length(finite(scale.control.heightSm, "scale.control.heightSm"));
  vars["--control-height-lg"] = length(finite(scale.control.heightLg, "scale.control.heightLg"));
  vars["--control-padding-x"] = length(finite(scale.control.paddingX, "scale.control.paddingX"));
  vars["--control-icon-size"] = length(finite(scale.control.iconSize, "scale.control.iconSize"));
  vars["--pad-card"] = remLength(scale.pad.card, "scale.pad.card");
  vars["--pad-card-lg"] = remLength(scale.pad.cardLg, "scale.pad.cardLg");
  vars["--pad-panel"] = remLength(scale.pad.panel, "scale.pad.panel");
  vars["--pad-page"] = remLength(scale.pad.page, "scale.pad.page");
  vars["--gap-stack"] = remLength(scale.gap.stack, "scale.gap.stack");
  vars["--gap-section"] = remLength(scale.gap.section, "scale.gap.section");
  vars["--weight-heading"] = String(finite(scale.type.headingWeight, "scale.type.headingWeight"));
  vars["--weight-strong"] = String(finite(scale.type.strongWeight, "scale.type.strongWeight"));
  vars["--weight-label"] = String(finite(scale.type.labelWeight, "scale.type.labelWeight"));
  return vars;
}

function safeColour(value) {
  if (typeof value !== "string" || !parseColor(value)) {
    throw new TypeError(`theme compile: refusing unsupported colour ${JSON.stringify(String(value))}`);
  }
  return value;
}

function roleVar(role) {
  if (typeof role !== "string" || !hasOwn(SEMANTIC_ROLES, role)) {
    throw new TypeError(`theme compile: unknown role ${JSON.stringify(String(role))}`);
  }
  return SEMANTIC_ROLES[role];
}

/** A role colour, optionally faded: `var(<role>)` or a colour-mix with transparent. */
function roleColor(role, opacity) {
  const variable = roleVar(role);
  if (opacity === undefined) return `var(${variable})`;
  return `color-mix(in srgb, var(${variable}) ${num(opacity * 100)}%, transparent)`;
}

/**
 * Font stack for one slot. Only the reading slot falls back to `serif` when its
 * family is Lora; display and body always fall back to `system-ui, sans-serif`.
 */
function fontStack(slot, family) {
  if (typeof family !== "string" || !hasOwn(FONT_FAMILIES, family)) {
    throw new TypeError(`theme compile: font ${JSON.stringify(String(family))} is not allow-listed`);
  }
  const fallback = slot === "reading" && family === "Lora" ? "serif" : "system-ui, sans-serif";
  return `var(${FONT_FAMILIES[family]}), ${fallback}`;
}

function gradientCss(gradient) {
  const stops = gradient.stops.map(stop => `${safeColour(stop.color)} ${num(stop.at)}%`);
  return `linear-gradient(${num(gradient.angle)}deg, ${stops.join(", ")})`;
}

function modeSource(theme, mode) {
  if (mode === "light") return { roles: theme.roles, gradients: theme.gradients };
  if (mode === "dark") {
    if (!theme.dark) throw new Error(`theme "${theme.id}" has no dark mode`);
    return theme.dark;
  }
  throw new TypeError(`theme compile: unknown mode ${JSON.stringify(String(mode))}`);
}

/**
 * The shadow an empty layer list compiles to: an invisible zero shadow. The bare
 * keyword `none` is not a box-shadow layer, so Tailwind's composed
 * `box-shadow: <ring>, <ring>, var(--shadow-*)` drops the whole declaration,
 * ring included, whenever a theme's shadow is empty (task 12e, B-1). `0 0 #0000`
 * paints nothing, as `none` does, and keeps every composed list valid.
 */
export const NO_SHADOW = "0 0 #0000";

/**
 * Renders a list of shadow layers as a CSS box-shadow value.
 * Layer form: `x y blur [spread] color`; 0 prints as `0`, spread is omitted
 * when 0, layers are joined with `", "`. An empty list is `NO_SHADOW`.
 *
 * @param {import("./theme-format.mjs").ShadowLayer[]} layers
 * @param {(layer: import("./theme-format.mjs").ShadowLayer) => string} resolveColor
 * @returns {string}
 */
export function formatShadow(layers, resolveColor) {
  if (layers.length === 0) return NO_SHADOW;
  return layers
    .map(layer => {
      const parts = [length(layer.x), length(layer.y), length(layer.blur)];
      const spread = layer.spread ?? 0;
      if (spread !== 0) parts.push(length(spread));
      parts.push(resolveColor(layer));
      return parts.join(" ");
    })
    .join(", ");
}

function cssLayerColour(layer) {
  return layer.role !== undefined ? roleColor(layer.role, layer.opacity) : safeColour(layer.color);
}

/**
 * Mode-independent variables: font stacks, radii, borders, shadows, control
 * lift and the page pattern.
 *
 * @param {object} theme ResolvedTheme
 * @returns {Record<string, string>}
 */
export function compileShapeVars(theme) {
  const vars = {};
  vars["--font-display"] = fontStack("display", theme.fonts.display);
  vars["--font-body"] = fontStack("body", theme.fonts.body);
  vars["--font-reading"] = fontStack("reading", theme.fonts.reading);
  vars["--font-sans"] = "var(--font-body)";
  vars["--font-serif"] = "var(--font-reading)";

  for (const role of RADIUS_ROLES) {
    vars[`--radius-${role}`] = length(theme.shape.radius[role]);
  }
  for (const role of OPTIONAL_RADIUS_ROLES) {
    vars[`--radius-${role}`] = length(theme.shape.radius[role] ?? theme.shape.radius.control);
  }
  Object.assign(vars, compileScaleVars(theme));
  for (const role of BORDER_ROLES) {
    const border = theme.shape.border[role];
    vars[`--border-width-${role}`] = length(border.width);
    vars[`--color-border-${role}`] = `var(${roleVar(border.role)})`;
  }
  // Always declared on every theme block. `initial` is guaranteed-invalid, so a filled control's
  // var(--color-border-control-filled, <its fill>) takes its own fill. Without this line, the
  // default :root block's Pop value would leak into themes that name no filled edge.
  const filledRole = theme.shape.border.control.filledRole;
  vars["--color-border-control-filled"] = filledRole === undefined ? "initial" : `var(${roleVar(filledRole)})`;
  for (const [role, variable] of Object.entries(SHADOW_VARS)) {
    vars[variable] = formatShadow(theme.shape.shadow[role], cssLayerColour);
  }

  // The base unit: unitless 0 for no lift (MyTutorOS, High contrast), px otherwise (Pop).
  vars["--control-lift"] = length(theme.shape.controlLift);

  const pattern = theme.shape.pagePattern;
  if (!PATTERN_KINDS.includes(pattern.kind)) {
    throw new TypeError(`theme compile: unknown pattern kind ${JSON.stringify(String(pattern.kind))}`);
  }
  if (pattern.kind === "none") {
    vars["--page-pattern"] = "none";
  } else {
    const colour = roleColor(pattern.role, pattern.opacity);
    vars["--page-pattern"] =
      pattern.kind === "grid"
        ? `linear-gradient(${colour} 1px, transparent 1px), linear-gradient(90deg, ${colour} 1px, transparent 1px)`
        : `radial-gradient(${colour} 1px, transparent 1px)`;
  }
  vars["--page-pattern-size"] = pattern.size === undefined ? "0" : length(pattern.size);

  return vars;
}

/**
 * Mode-dependent variables: every semantic role for `mode`, plus the hero and
 * brand gradients.
 *
 * @param {object} theme ResolvedTheme
 * @param {"light" | "dark"} mode
 * @returns {Record<string, string>}
 */
export function compileModeVars(theme, mode) {
  const source = modeSource(theme, mode);
  const vars = {};
  for (const [role, variable] of Object.entries(SEMANTIC_ROLES)) {
    vars[variable] = safeColour(source.roles[role]);
  }
  vars["--gradient-hero"] = gradientCss(source.gradients.hero);
  vars["--gradient-brand"] = gradientCss(source.gradients.brand);
  vars["--color-brand-hover-text"] = `var(${SEMANTIC_ROLES[outlineHoverTextRole(source.roles)]})`;
  vars["--shadow-focus-select"] = selectFocusHalo(source.roles, theme.shape.border.control.role);
  return vars;
}

/** The solid focus halo: the focus ring itself, 3px, the same geometry as --shadow-focus. */
const SOLID_FOCUS_HALO = "0 0 0 3px";

/**
 * The focus halo of an antd select, for one colour mode. A select whose control
 * edge changes colour on focus shows that change, so it keeps the soft halo
 * (`--shadow-focus`, 28 percent). When the edge already equals the focus ring in
 * this mode (Pop: ink on ink, in light and dark), the edge shows nothing on focus,
 * so the halo is the only indicator and must be solid to reach 3:1 (task 12e, S-2).
 * The rule reads the theme's own colours; no theme id is named.
 *
 * @param {Record<string, string>} roles the roles for one mode
 * @param {string} edgeRole the control border's role (shape.border.control.role)
 * @returns {string}
 */
function selectFocusHalo(roles, edgeRole) {
  const edge = parseColor(safeColour(roles[edgeRole]));
  const ring = parseColor(safeColour(roles.focusRing));
  const sameColour =
    edge !== null && ring !== null && edge.r === ring.r && edge.g === ring.g && edge.b === ring.b && edge.a === ring.a;
  return sameColour ? `${SOLID_FOCUS_HALO} var(${roleVar("focusRing")})` : "var(--shadow-focus)";
}

/** The backgrounds an outline primary button's hover text sits on: its surface, the canvas and its brand tint. */
const OUTLINE_HOVER_BACKGROUNDS = ["surface", "canvas", "brandSoft"];

/**
 * The role an outline primary button's hover text takes. brandHover (the base hover colour)
 * is used only where it reads at 4.5:1 on every background in OUTLINE_HOVER_BACKGROUNDS;
 * elsewhere the text takes brandText, which the validator keeps readable.
 *
 * @param {Record<string, string>} roles the roles for one mode
 * @returns {"brandHover" | "brandText"}
 */
function outlineHoverTextRole(roles) {
  const readable = OUTLINE_HOVER_BACKGROUNDS.every(bg => contrastRatio(roles.brandHover, roles[bg]) >= 4.5);
  return readable ? "brandHover" : "brandText";
}

/** A role colour as a concrete value for antd, which cannot read CSS variables. */
function concreteColour(value, opacity) {
  const colour = safeColour(value);
  if (opacity === undefined) return colour;
  const parsed = parseColor(colour);
  const alpha = parsed.a * opacity;
  return `rgba(${Math.round(parsed.r)}, ${Math.round(parsed.g)}, ${Math.round(parsed.b)}, ${num(alpha)})`;
}

/**
 * Dark-only text tokens. In dark mode `brand` is a fill (it sits under white
 * labels) and fails 4.5:1 as text on dark surfaces, so antd text that takes its
 * colour from the brand uses `brandText` (links, selected and active tab text,
 * active page text) or `brandSoftForeground` (hover text). Both are readable on
 * canvas and surface; the Pagination active item text is checked against
 * `brandSoft`, its own fill. Light output never reads this.
 *
 * Segmented in dark: the track is `surfaceMuted` and the selected item is
 * `surfaceInverse` with `textInverse` labels. The dark surface roles differ by at
 * most about 1.3:1 from each other, so a selected item cannot be a surface step
 * away from the track (3:1 needed); the inverse surface is light on dark and
 * clears 3:1 in every dark set. Labels take `textMuted` on the track.
 *
 * @param {object} config antd config for dark mode
 * @param {Record<string, string>} roles dark roles
 * @returns {{ token: object, components: object }}
 */
function withDarkText(config, roles) {
  const overrides = {
    token: {
      colorLink: roles.brandText,
      colorLinkHover: roles.brandSoftForeground,
      colorLinkActive: roles.brandText,
      colorPrimaryText: roles.brandText,
      colorPrimaryTextHover: roles.brandSoftForeground,
      colorPrimaryTextActive: roles.brandText,
    },
    components: {
      Tabs: {
        itemSelectedColor: roles.brandText,
        itemHoverColor: roles.brandSoftForeground,
        itemActiveColor: roles.brandText,
      },
      Pagination: {
        itemActiveColor: roles.brandSoftForeground,
        itemActiveColorHover: roles.brandSoftForeground,
      },
      Menu: {
        horizontalItemSelectedColor: roles.brandText,
        horizontalItemHoverColor: roles.brandSoftForeground,
      },
      Segmented: {
        trackBg: roles.surfaceMuted,
        itemColor: roles.textMuted,
        itemSelectedBg: roles.surfaceInverse,
        itemSelectedColor: roles.textInverse,
      },
    },
  };
  const components = { ...config.components };
  for (const [name, values] of Object.entries(overrides.components)) {
    components[name] = { ...config.components[name], ...values };
  }
  return { token: { ...config.token, ...overrides.token }, components };
}

const WHITE = "#ffffff";
const LABEL_MIN_CONTRAST = 4.5;

/**
 * Tooltip fill. antd sets tooltip text to white, so the fill must take white at
 * 4.5:1. `ink` does in every built-in light set and in the MyTutorOS, High
 * contrast and Friendly dark sets, so those keep it. Pop dark flips `ink` to
 * near-white, which would put white text on white; it falls back to its dark
 * surface instead.
 *
 * @param {Record<string, string>} roles roles for the mode being compiled
 * @returns {string} the Tooltip `colorBgSpotlight`
 */
function tooltipFill(roles) {
  return contrastRatio(WHITE, roles.ink) >= LABEL_MIN_CONTRAST ? roles.ink : roles.surfaceMuted;
}

/**
 * Primary button label override. antd's label is white. Where white does not
 * reach 4.5:1 on the brand fill (Pop's pale pink), the label is `brandForeground`.
 * Otherwise no key is emitted, so MyTutorOS and High contrast output is unchanged.
 *
 * @param {Record<string, string>} roles roles for the mode being compiled
 * @returns {{ primaryColor?: string }}
 */
function primaryLabel(roles) {
  return contrastRatio(WHITE, roles.brand) >= LABEL_MIN_CONTRAST
    ? {}
    : { primaryColor: roles.brandForeground };
}

/** True for pure opaque white, the antd default for solid labels. */
function isWhite(value) {
  const colour = parseColor(value);
  return colour !== null && colour.r === 255 && colour.g === 255 && colour.b === 255 && colour.a === 1;
}

/**
 * Danger button label. antd paints a danger button's text with colorTextLightSolid
 * (white). The key is emitted only when the theme's danger foreground is not white,
 * so themes that keep white (MyTutorOS, High contrast light) emit nothing new.
 *
 * @param {Record<string, string>} roles roles for the mode being compiled
 * @returns {{ dangerColor?: string }}
 */
function dangerLabel(roles) {
  return isWhite(roles.dangerForeground) ? {} : { dangerColor: roles.dangerForeground };
}


/**
 * Solid radio button label. antd paints the checked label with
 * buttonSolidCheckedColor (white by default). Same rule as dangerLabel.
 *
 * @param {Record<string, string>} roles roles for the mode being compiled
 * @returns {{ buttonSolidCheckedColor?: string }}
 */
function solidRadioLabel(roles) {
  return isWhite(roles.brandForeground) ? {} : { buttonSolidCheckedColor: roles.brandForeground };
}

/**
 * Light-only brand text. antd reads `brand` as text for links and tab state.
 * Where brand fails 4.5:1 on the surfaces (Pop's pale pink), those tokens read
 * `brandText` instead. Where brand fails on `brandSoft` (Friendly's butter), the
 * pagination active item reads `brandSoftForeground`. A brand that passes both
 * changes nothing, so MyTutorOS and High contrast light output is unchanged.
 *
 * @param {{ token: object, components: object }} config light antd config
 * @param {Record<string, string>} roles light roles
 * @returns {{ token: object, components: object }}
 */
function withLightBrandText(config, roles) {
  const token = { ...config.token };
  const components = { ...config.components };
  const onSurfaces =
    contrastRatio(roles.brand, roles.canvas) >= LABEL_MIN_CONTRAST &&
    contrastRatio(roles.brand, roles.surface) >= LABEL_MIN_CONTRAST;
  if (!onSurfaces) {
    Object.assign(token, {
      colorLink: roles.brandText,
      colorLinkHover: roles.brandText,
      colorPrimaryText: roles.brandText,
      colorPrimaryTextHover: roles.brandText,
      colorPrimaryTextActive: roles.brandText,
    });
    components.Tabs = { ...config.components.Tabs, itemSelectedColor: roles.brandText, itemHoverColor: roles.brandText };
  }
  const onSoft = contrastRatio(roles.brand, roles.brandSoft) >= LABEL_MIN_CONTRAST;
  if (!onSoft) {
    components.Pagination = {
      ...config.components.Pagination,
      itemActiveColor: roles.brandSoftForeground,
      itemActiveColorHover: roles.brandSoftForeground,
    };
  }
  return { token, components };
}

/**
 * antd seed tokens that follow the scale. Each is emitted only when it differs from antd's
 * own default, so a theme on the stock scale emits nothing new: `sizeUnit` (antd derives its
 * paddings, margins and gaps from it), `controlPaddingHorizontal` and `fontWeightStrong`.
 *
 * @param {object} scale resolved theme.scale
 * @returns {Record<string, number>}
 */
function antdScaleTokens(scale) {
  const tokens = {};
  if (scale.spaceUnit !== 4) tokens.sizeUnit = scale.spaceUnit;
  if (scale.control.paddingX !== 12) tokens.controlPaddingHorizontal = scale.control.paddingX;
  if (scale.type.strongWeight !== 600) tokens.fontWeightStrong = scale.type.strongWeight;
  return tokens;
}

/**
 * antd ThemeConfig for `mode`, without `algorithm` (added at runtime).
 * Radii come from `shape.radius`; shadows are resolved to concrete colours.
 * Dark adds the brand-text overrides in withDarkText; light reads brandText
 * only where brand is not readable as text (withLightBrandText).
 *
 * @param {object} theme ResolvedTheme
 * @param {"light" | "dark"} mode
 * @returns {{ token: object, components: object }}
 */
export function compileAntd(theme, mode) {
  const { roles } = modeSource(theme, mode);
  const radius = theme.shape.radius;
  const largeRadius = antdLargeRadius(radius);
  const scale = theme.scale ?? SCALE_DEFAULTS;
  const { height, heightSm, heightLg } = scale.control;
  const shadow = name =>
    formatShadow(theme.shape.shadow[name], layer =>
      layer.role !== undefined
        ? concreteColour(roles[layer.role], layer.opacity)
        : safeColour(layer.color),
    );

  const config = {
    token: {
      colorPrimary: roles.brand,
      colorPrimaryHover: roles.brandHover,
      colorPrimaryActive: roles.brandStrong,
      colorText: roles.text,
      colorTextSecondary: roles.textMuted,
      colorTextTertiary: roles.textSubtle,
      colorTextQuaternary: roles.textSubtle,
      colorBgLayout: roles.canvas,
      colorBgContainer: roles.surface,
      colorBgElevated: roles.surfaceRaised,
      colorBorder: roles.border,
      colorBorderSecondary: roles.borderSubtle,
      colorSuccess: roles.success,
      colorWarning: roles.warning,
      colorError: roles.danger,
      colorInfo: roles.info,
      colorLink: roles.brand,
      colorLinkHover: roles.brandHover,
      borderRadius: radius.control,
      borderRadiusLG: radius.card,
      borderRadiusSM: radius.chip,
      controlHeight: height,
      controlHeightSM: heightSm,
      controlHeightLG: heightLg,
      fontFamily: "var(--font-body), system-ui, sans-serif",
      fontSize: 14,
      boxShadow: shadow("card"),
      boxShadowSecondary: shadow("raised"),
      ...antdScaleTokens(scale),
    },
    components: {
      Button: {
        controlHeight: height,
        controlHeightSM: heightSm,
        controlHeightLG: heightLg,
        borderRadius: radius.control,
        borderRadiusSM: radius.chip,
        borderRadiusLG: largeRadius,
        fontWeight: scale.type.labelWeight,
        primaryShadow: "none",
        defaultShadow: "none",
        dangerShadow: "none",
        colorPrimary: roles.brand,
        colorPrimaryHover: roles.brandHover,
        colorPrimaryActive: roles.brandStrong,
        ...primaryLabel(roles),
        ...dangerLabel(roles),
      },
      Card: {
        borderRadiusLG: radius.card,
        paddingLG: scale.pad.cardLg,
        colorBorderSecondary: roles.borderSubtle,
        headerFontSize: 16,
        headerHeight: 48,
      },
      Checkbox: { borderRadiusSM: 4, colorPrimary: roles.brand },
      Radio: { colorPrimary: roles.brand, ...solidRadioLabel(roles) },
      Switch: { colorPrimary: roles.brand },
      Input: {
        controlHeight: height,
        activeBorderColor: roles.brand,
        hoverBorderColor: roles.borderStrong,
        activeShadow: `0 0 0 3px ${roles.brandSoft}`,
      },
      InputNumber: {
        controlHeight: height,
        activeBorderColor: roles.brand,
        hoverBorderColor: roles.borderStrong,
        activeShadow: `0 0 0 3px ${roles.brandSoft}`,
      },
      Select: {
        controlHeight: height,
        optionSelectedBg: roles.brandSoft,
        borderRadius: radius.control,
      },
      DatePicker: { controlHeight: height },
      Tabs: {
        inkBarColor: roles.brand,
        itemSelectedColor: roles.brand,
        itemHoverColor: roles.brandHover,
        titleFontSize: 14,
      },
      Menu: {
        itemSelectedBg: roles.brandSoft,
        itemSelectedColor: roles.brandSoftForeground,
        itemBorderRadius: radius.control,
        itemHeight: 40,
        itemHoverBg: roles.surfaceMuted,
        itemHoverColor: roles.text,
      },
      Tag: { defaultBg: roles.surfaceSubtle, borderRadiusSM: 999 },
      Modal: { borderRadiusLG: radius.card, titleFontSize: 17 },
      Drawer: {},
      Progress: { defaultColor: roles.brand, remainingColor: roles.surfaceMuted },
      Table: { headerBg: roles.surfaceSubtle, borderRadius: largeRadius },
      Tooltip: { borderRadius: radius.chip, colorBgSpotlight: tooltipFill(roles) },
      Segmented: {
        itemSelectedBg: roles.surface,
        trackBg: roles.surfaceMuted,
        borderRadius: radius.control,
      },
      Pagination: { itemActiveBg: roles.brandSoft },
      Empty: { colorTextDisabled: roles.textSubtle },
      Alert: { borderRadiusLG: largeRadius },
      Avatar: { borderRadius: 999 },
    },
  };
  return mode === "dark" ? withDarkText(config, roles) : withLightBrandText(config, roles);
}

/**
 * Shape plus mode variables, the antd config and the colour scheme for `mode`.
 *
 * @param {object} theme ResolvedTheme
 * @param {"light" | "dark"} mode
 * @returns {{ cssVars: Record<string, string>, antdConfig: object, colorScheme: "light" | "dark" }}
 */
export function compileTheme(theme, mode) {
  return {
    cssVars: { ...compileShapeVars(theme), ...compileModeVars(theme, mode) },
    antdConfig: compileAntd(theme, mode),
    colorScheme: mode,
  };
}

function declarations(vars) {
  return Object.entries(vars).map(([name, value]) => `  ${name}: ${value};`);
}

/**
 * Throws if CSS text contains a forbidden token (case-insensitive). Defence in
 * depth: validated input cannot produce these, so this guards the emitter.
 *
 * @param {string} css
 * @returns {void}
 */
export function assertSafeCss(css) {
  const lower = css.toLowerCase();
  for (const forbidden of FORBIDDEN_CSS) {
    if (lower.includes(forbidden)) throw new TypeError(`theme compile: output contains ${forbidden}`);
  }
}

/**
 * CSS for one theme. The light block carries `color-scheme`, shape variables
 * and light mode variables. A dark block (only when `dark` is set) carries
 * `color-scheme: dark` and dark mode variables. For the default theme the
 * selectors also match an unthemed document.
 *
 * @param {object} theme ResolvedTheme
 * @param {{ isDefault: boolean }} options
 * @returns {string}
 */
export function themeCss(theme, { isDefault }) {
  if (!ID_RE.test(theme.id)) throw new TypeError(`theme compile: invalid theme id`);
  const id = theme.id;
  const lightSelector = isDefault
    ? `:root, :root[data-theme="${id}"]`
    : `:root[data-theme="${id}"]`;
  const lines = [
    `${lightSelector} {`,
    "  color-scheme: light;",
    ...declarations({ ...compileShapeVars(theme), ...compileModeVars(theme, "light") }),
    "}",
  ];
  if (theme.dark) {
    const darkSelector = isDefault
      ? `:root[data-mode="dark"]:not([data-theme]), :root[data-theme="${id}"][data-mode="dark"]`
      : `:root[data-theme="${id}"][data-mode="dark"]`;
    lines.push("", `${darkSelector} {`, "  color-scheme: dark;", ...declarations(compileModeVars(theme, "dark")), "}");
  }
  const css = lines.join("\n");
  assertSafeCss(css);
  return css;
}
