import type { CodeBlockThemeId, PrismTheme } from "./code-block-theme-options";

import oneDark from "react-syntax-highlighter/dist/esm/styles/prism/one-dark";

/**
 * Lazy Prism style loader used by the code-block preview.
 *
 * Only the default one-dark theme is statically imported; every other theme is
 * a dynamic import, so the General settings route downloads a single style
 * chunk (at most) when the preview is shown and changes selection.
 */
const LOADERS: Record<CodeBlockThemeId, () => Promise<PrismTheme>> = {
  oneDark: () => Promise.resolve(oneDark),
  a11yDark: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/a11y-dark").then(
      (module) => module.default,
    ),
  a11yOneLight: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/a11y-one-light").then(
      (module) => module.default,
    ),
  atomDark: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/atom-dark").then(
      (module) => module.default,
    ),
  base16AteliersulphurpoolLight: () =>
    import(
      "react-syntax-highlighter/dist/esm/styles/prism/base16-ateliersulphurpool.light"
    ).then((module) => module.default),
  cb: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/cb").then(
      (module) => module.default,
    ),
  coldarkCold: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/coldark-cold").then(
      (module) => module.default,
    ),
  coldarkDark: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/coldark-dark").then(
      (module) => module.default,
    ),
  coyWithoutShadows: () =>
    import(
      "react-syntax-highlighter/dist/esm/styles/prism/coy-without-shadows"
    ).then((module) => module.default),
  coy: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/coy").then(
      (module) => module.default,
    ),
  darcula: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/darcula").then(
      (module) => module.default,
    ),
  dark: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/dark").then(
      (module) => module.default,
    ),
  dracula: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/dracula").then(
      (module) => module.default,
    ),
  duotoneDark: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/duotone-dark").then(
      (module) => module.default,
    ),
  duotoneEarth: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/duotone-earth").then(
      (module) => module.default,
    ),
  duotoneForest: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/duotone-forest").then(
      (module) => module.default,
    ),
  duotoneLight: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/duotone-light").then(
      (module) => module.default,
    ),
  duotoneSea: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/duotone-sea").then(
      (module) => module.default,
    ),
  duotoneSpace: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/duotone-space").then(
      (module) => module.default,
    ),
  funky: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/funky").then(
      (module) => module.default,
    ),
  ghcolors: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/ghcolors").then(
      (module) => module.default,
    ),
  gruvboxDark: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/gruvbox-dark").then(
      (module) => module.default,
    ),
  gruvboxLight: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/gruvbox-light").then(
      (module) => module.default,
    ),
  holiTheme: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/holi-theme").then(
      (module) => module.default,
    ),
  hopscotch: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/hopscotch").then(
      (module) => module.default,
    ),
  lucario: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/lucario").then(
      (module) => module.default,
    ),
  materialDark: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/material-dark").then(
      (module) => module.default,
    ),
  materialLight: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/material-light").then(
      (module) => module.default,
    ),
  materialOceanic: () =>
    import(
      "react-syntax-highlighter/dist/esm/styles/prism/material-oceanic"
    ).then((module) => module.default),
  nightOwl: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/night-owl").then(
      (module) => module.default,
    ),
  nord: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/nord").then(
      (module) => module.default,
    ),
  okaidia: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/okaidia").then(
      (module) => module.default,
    ),
  oneLight: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/one-light").then(
      (module) => module.default,
    ),
  pojoaque: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/pojoaque").then(
      (module) => module.default,
    ),
  prism: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/prism").then(
      (module) => module.default,
    ),
  shadesOfPurple: () =>
    import(
      "react-syntax-highlighter/dist/esm/styles/prism/shades-of-purple"
    ).then((module) => module.default),
  solarizedDarkAtom: () =>
    import(
      "react-syntax-highlighter/dist/esm/styles/prism/solarized-dark-atom"
    ).then((module) => module.default),
  solarizedlight: () =>
    import(
      "react-syntax-highlighter/dist/esm/styles/prism/solarizedlight"
    ).then((module) => module.default),
  synthwave84: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/synthwave84").then(
      (module) => module.default,
    ),
  tomorrow: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/tomorrow").then(
      (module) => module.default,
    ),
  twilight: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/twilight").then(
      (module) => module.default,
    ),
  vsDark: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/vs-dark").then(
      (module) => module.default,
    ),
  vs: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/vs").then(
      (module) => module.default,
    ),
  vscDarkPlus: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/vsc-dark-plus").then(
      (module) => module.default,
    ),
  xonokai: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/xonokai").then(
      (module) => module.default,
    ),
  zTouch: () =>
    import("react-syntax-highlighter/dist/esm/styles/prism/z-touch").then(
      (module) => module.default,
    ),
};

const loaded = new Map<CodeBlockThemeId, PrismTheme>();

/** The default style, available without an async import. */
export function defaultCodeBlockThemeStyle(): PrismTheme {
  return oneDark;
}

/** Load one theme's style; unknown IDs and load failures fall back to oneDark. */
export async function loadCodeBlockThemeStyle(
  id: string,
): Promise<PrismTheme> {
  const themeId = id in LOADERS ? (id as CodeBlockThemeId) : "oneDark";
  const cached = loaded.get(themeId);
  if (cached) return cached;
  try {
    const style = await LOADERS[themeId]();
    loaded.set(themeId, style);
    return style;
  } catch {
    return oneDark;
  }
}
