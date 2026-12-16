import type {
  CodeBlockThemeId,
  PrismTheme,
} from "./code-block-theme-options";
import {
  CODE_BLOCK_THEME_OPTIONS as CODE_BLOCK_THEME_CHOICES,
  DEFAULT_CODE_BLOCK_THEME_ID,
  getCodeBlockThemeBackground,
} from "./code-block-theme-options";

export type { CodeBlockThemeId, PrismTheme } from "./code-block-theme-options";
export {
  DEFAULT_CODE_BLOCK_THEME_ID,
  getCodeBlockThemeBackground,
} from "./code-block-theme-options";

// Individual theme imports - using direct imports, not barrel imports
import oneDark from "react-syntax-highlighter/dist/esm/styles/prism/one-dark";
import a11yDark from "react-syntax-highlighter/dist/esm/styles/prism/a11y-dark";
import a11yOneLight from "react-syntax-highlighter/dist/esm/styles/prism/a11y-one-light";
import atomDark from "react-syntax-highlighter/dist/esm/styles/prism/atom-dark";
import base16AteliersulphurpoolLight from "react-syntax-highlighter/dist/esm/styles/prism/base16-ateliersulphurpool.light";
import cb from "react-syntax-highlighter/dist/esm/styles/prism/cb";
import coldarkCold from "react-syntax-highlighter/dist/esm/styles/prism/coldark-cold";
import coldarkDark from "react-syntax-highlighter/dist/esm/styles/prism/coldark-dark";
import coyWithoutShadows from "react-syntax-highlighter/dist/esm/styles/prism/coy-without-shadows";
import coy from "react-syntax-highlighter/dist/esm/styles/prism/coy";
import darcula from "react-syntax-highlighter/dist/esm/styles/prism/darcula";
import dark from "react-syntax-highlighter/dist/esm/styles/prism/dark";
import dracula from "react-syntax-highlighter/dist/esm/styles/prism/dracula";
import duotoneDark from "react-syntax-highlighter/dist/esm/styles/prism/duotone-dark";
import duotoneEarth from "react-syntax-highlighter/dist/esm/styles/prism/duotone-earth";
import duotoneForest from "react-syntax-highlighter/dist/esm/styles/prism/duotone-forest";
import duotoneLight from "react-syntax-highlighter/dist/esm/styles/prism/duotone-light";
import duotoneSea from "react-syntax-highlighter/dist/esm/styles/prism/duotone-sea";
import duotoneSpace from "react-syntax-highlighter/dist/esm/styles/prism/duotone-space";
import funky from "react-syntax-highlighter/dist/esm/styles/prism/funky";
import ghcolors from "react-syntax-highlighter/dist/esm/styles/prism/ghcolors";
import gruvboxDark from "react-syntax-highlighter/dist/esm/styles/prism/gruvbox-dark";
import gruvboxLight from "react-syntax-highlighter/dist/esm/styles/prism/gruvbox-light";
import holiTheme from "react-syntax-highlighter/dist/esm/styles/prism/holi-theme";
import hopscotch from "react-syntax-highlighter/dist/esm/styles/prism/hopscotch";
import lucario from "react-syntax-highlighter/dist/esm/styles/prism/lucario";
import materialDark from "react-syntax-highlighter/dist/esm/styles/prism/material-dark";
import materialLight from "react-syntax-highlighter/dist/esm/styles/prism/material-light";
import materialOceanic from "react-syntax-highlighter/dist/esm/styles/prism/material-oceanic";
import nightOwl from "react-syntax-highlighter/dist/esm/styles/prism/night-owl";
import nord from "react-syntax-highlighter/dist/esm/styles/prism/nord";
import okaidia from "react-syntax-highlighter/dist/esm/styles/prism/okaidia";
import oneLight from "react-syntax-highlighter/dist/esm/styles/prism/one-light";
import pojoaque from "react-syntax-highlighter/dist/esm/styles/prism/pojoaque";
import prism from "react-syntax-highlighter/dist/esm/styles/prism/prism";
import shadesOfPurple from "react-syntax-highlighter/dist/esm/styles/prism/shades-of-purple";
import solarizedDarkAtom from "react-syntax-highlighter/dist/esm/styles/prism/solarized-dark-atom";
import solarizedlight from "react-syntax-highlighter/dist/esm/styles/prism/solarizedlight";
import synthwave84 from "react-syntax-highlighter/dist/esm/styles/prism/synthwave84";
import tomorrow from "react-syntax-highlighter/dist/esm/styles/prism/tomorrow";
import twilight from "react-syntax-highlighter/dist/esm/styles/prism/twilight";
import vsDark from "react-syntax-highlighter/dist/esm/styles/prism/vs-dark";
import vs from "react-syntax-highlighter/dist/esm/styles/prism/vs";
import vscDarkPlus from "react-syntax-highlighter/dist/esm/styles/prism/vsc-dark-plus";
import xonokai from "react-syntax-highlighter/dist/esm/styles/prism/xonokai";
import zTouch from "react-syntax-highlighter/dist/esm/styles/prism/z-touch";

const THEME_STYLES: Record<CodeBlockThemeId, PrismTheme> = {
  a11yDark,
  a11yOneLight,
  atomDark,
  base16AteliersulphurpoolLight,
  cb,
  coldarkCold,
  coldarkDark,
  coyWithoutShadows,
  coy,
  darcula,
  dark,
  dracula,
  duotoneDark,
  duotoneEarth,
  duotoneForest,
  duotoneLight,
  duotoneSea,
  duotoneSpace,
  funky,
  ghcolors,
  gruvboxDark,
  gruvboxLight,
  holiTheme,
  hopscotch,
  lucario,
  materialDark,
  materialLight,
  materialOceanic,
  nightOwl,
  nord,
  okaidia,
  oneDark,
  oneLight,
  pojoaque,
  prism,
  shadesOfPurple,
  solarizedDarkAtom,
  solarizedlight,
  synthwave84,
  tomorrow,
  twilight,
  vsDark,
  vs,
  vscDarkPlus,
  xonokai,
  zTouch,
};

/** A single Prism theme option with display label and the style object. */
export interface CodeBlockThemeOption {
  /** Stable camelCase ID used for storage and lookup. */
  id: CodeBlockThemeId;
  /** Human-readable label (e.g., "One Dark", "VSC Dark Plus"). */
  label: string;
  /** The Prism style object for syntax highlighting. */
  style: PrismTheme;
}

/** All installed Prism themes available as selectable options (with styles).
 *
 * Heavy static registry kept for direct style lookups and tests; UI surfaces
 * that only need labels/ids import `code-block-theme-options` instead.
 */
export const CODE_BLOCK_THEME_OPTIONS: readonly CodeBlockThemeOption[] =
  CODE_BLOCK_THEME_CHOICES.map((choice) => ({
    ...choice,
    style: THEME_STYLES[choice.id],
  }));

/** Get a Prism theme style by ID, falling back to oneDark for invalid IDs. */
export function getCodeBlockTheme(id: string): PrismTheme {
  const option = CODE_BLOCK_THEME_OPTIONS.find((opt) => opt.id === id);
  return option?.style ?? oneDark;
}
