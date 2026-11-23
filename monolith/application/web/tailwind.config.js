/**
 * Theme colours, radii, shadows, typography and z-index are generated from
 * shared/design/source. Do not add design values here: change the token source
 * and run `npm run tokens:build`.
 *
 * Theme colours live in CSS variables that hold whole colour values rather than
 * channel triplets. Tailwind cannot fold an opacity modifier into such a value,
 * so `color-mix` gives the modifier somewhere to land. At full opacity it
 * resolves to the variable untouched.
 */
const designTheme = require("./shared/design/generated/tailwind-theme.cjs")

module.exports = {
  // The colour-mode runtime sets <html data-mode="dark"> and never a `dark` class.
  darkMode: ['selector', '[data-mode="dark"]'],
  // Preflight is imported in globals.css as @layer base, so antd (@layer antd) can override it.
  corePlugins: { preflight: false },
  content: [
    './pages/**/*.{js,ts,jsx,tsx,mdx}',
    './components/**/*.{js,ts,jsx,tsx,mdx}',
    './features/**/*.{js,ts,jsx,tsx,mdx}',
    './shared/**/*.{js,ts,jsx,tsx,mdx}',
    './app/**/*.{js,ts,jsx,tsx,mdx}',
    './lib/**/*.{js,ts,jsx,tsx,mdx}',
    './hooks/**/*.{js,ts,jsx,tsx,mdx}',
  ],
  theme: {
    extend: designTheme,
  },
  plugins: [],
}
