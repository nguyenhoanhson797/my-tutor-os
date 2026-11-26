/**
 * CopilotKit's v2 stylesheet is a Tailwind v4 build. The app is on Tailwind v3,
 * whose PostCSS plugin treats `@layer base|components|utilities` as its own and
 * fails the build with "no matching `@tailwind base` directive".
 *
 * This loader runs before PostCSS and only for `@copilotkit/**` CSS. It moves
 * those three blocks into CopilotKit-owned cascade layers, preserving their
 * order, so the vendored stylesheet passes through unchanged and cannot
 * reorder the app's own (mostly unlayered) rules.
 */
const LAYER_ORDER =
  "theme, cpk-base, cpk-components, cpk-utilities, properties";

module.exports = function copilotKitCssLayers(source) {
  return (
    `@layer ${LAYER_ORDER};\n` +
    source
      .replace(/@layer\s+base\b/g, "@layer cpk-base")
      .replace(/@layer\s+components\b/g, "@layer cpk-components")
      .replace(/@layer\s+utilities\b/g, "@layer cpk-utilities")
  );
};
