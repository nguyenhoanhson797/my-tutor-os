import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { CODE_BLOCK_THEME_OPTIONS } from "@/features/settings/model/code-block-themes";

const generalPagePath = path.join(
  process.cwd(),
  "features",
  "settings",
  "sections",
  "GeneralSettingsPage.tsx",
);

function readGeneralPage() {
  return fs.readFileSync(generalPagePath, "utf8");
}

test("settings source contract: language settings live on General", () => {
  const general = readGeneralPage();

  assert.match(general, /title=\{t\("Language"\)\}/);
  assert.match(general, /updateLanguage/);
  assert.match(general, /updateResponseLanguage/);
});

test("settings source contract: model output language offers the extended registry", () => {
  const general = readGeneralPage();

  assert.match(general, /RESPONSE_LANGUAGE_OPTIONS\.map/);
  const responseRow = general.indexOf('t("Model output language")');
  const responseControl = general.indexOf("<Select", responseRow);
  const responseHandler = general.indexOf(
    "updateResponseLanguage",
    responseControl,
  );
  assert.notEqual(responseRow, -1);
  assert.notEqual(responseControl, -1);
  assert.notEqual(responseHandler, -1);
});

test("general source contract: code blocks follow the appearance section", () => {
  const source = readGeneralPage();

  const themeIndex = source.indexOf('title={t("Appearance")}');
  const codeBlocksIndex = source.indexOf('title={t("Code blocks")}');

  assert.notEqual(themeIndex, -1, "Appearance section should exist");
  assert.notEqual(codeBlocksIndex, -1, "Code blocks section should exist");
  assert.ok(
    codeBlocksIndex > themeIndex,
    "Code blocks section should come after Appearance",
  );
});

test("general source contract: code-block controls use the settings context", () => {
  const source = readGeneralPage();

  assert.match(source, /codeBlockTheme/);
  assert.match(source, /updateCodeBlockTheme/);
  assert.match(source, /codeBlockShowLineNumbers/);
  assert.match(source, /updateCodeBlockShowLineNumbers/);
  assert.match(source, /codeBlockWrapLongLines/);
  assert.match(source, /updateCodeBlockWrapLongLines/);
  assert.match(source, /CODE_BLOCK_THEME_OPTIONS/);
  assert.match(source, /<Toggle/);
});

test("general source contract: switch checked state has no page-local mirror", () => {
  const source = readGeneralPage();

  // Values come straight from the settings context (backed by AppShellContext,
  // the single source of truth), not a page-local storage-hydrated mirror.
  assert.match(
    source,
    /checked=\{codeBlockShowLineNumbers\}/,
    "Show line numbers switch should render from the context value, not page-local state.",
  );
  assert.match(
    source,
    /checked=\{codeBlockWrapLongLines\}/,
    "Wrap long lines switch should render from the context value, not page-local state.",
  );
});

test("general source contract: select maps the shared theme registry", () => {
  const source = readGeneralPage();

  assert.ok(CODE_BLOCK_THEME_OPTIONS.length > 0);
  assert.match(source, /CODE_BLOCK_THEME_OPTIONS\.map/);
});

test("general source contract: preview contains a line that demonstrates wrapping", () => {
  const source = readGeneralPage();
  const previewSource =
    source.match(/const CODE_BLOCK_PREVIEW_SNIPPET = `([\s\S]*?)`;/)?.[1] ?? "";

  assert.ok(previewSource, "The fixed Python preview snippet should exist");
  assert.ok(
    previewSource.split("\n").some((line) => line.length >= 120),
    "The preview needs a 120+ character line so Wrap long lines has a visible effect",
  );
});

test("general source contract: theme grid, then Mode, then the code-block layer", () => {
  const source = readGeneralPage();

  const gridIndex = source.indexOf("appearanceThemeIds().map");
  const modeIndex = source.indexOf('title={t("Mode")}');
  const codeBlocksIndex = source.indexOf('title={t("Code blocks")}');
  // The kit's Advanced layer (item 78) delegates to SettingsAdvanced; the
  // ordering contract this test guards is unchanged.
  const advancedIndex = source.indexOf("<Advanced");

  assert.notEqual(gridIndex, -1, "Theme grid should map appearanceThemeIds()");
  assert.notEqual(modeIndex, -1, "Mode row should exist");
  assert.ok(gridIndex < modeIndex, "Mode row should come after the theme grid");
  assert.ok(modeIndex < advancedIndex, "Essentials stay outside the Advanced layer");
  assert.ok(advancedIndex < codeBlocksIndex, "Code blocks live in the Advanced layer");
});

test("general source contract: the mode control is driven by the staged colour mode", () => {
  const source = readGeneralPage();

  assert.match(source, /colorMode/);
  assert.match(source, /updateColorMode/);
  assert.match(source, /label=\{t\("Mode"\)\}/);
  assert.match(source, /t\("Match system"\)/);
  assert.match(source, /t\("This theme has no dark version\."\)/);
});

test("general copy: the old only-theme paragraph and the old section description are gone", () => {
  const source = readGeneralPage();

  assert.doesNotMatch(source, /clean light theme/);
  assert.doesNotMatch(source, /only theme/);
  assert.doesNotMatch(source, /Pick the colour palette and interface style/);
  assert.match(source, /Pick a theme and whether it shows light or dark\./);
  assert.match(source, /How the app looks and talks\./);
});

test("general source contract: the preview card uses design-scale text sizes, not arbitrary ones", () => {
  const source = fs.readFileSync(
    path.join(process.cwd(), "features", "settings", "components", "ThemePreviewCard.tsx"),
    "utf8",
  );

  assert.doesNotMatch(source, /text-\[\d/, "Preview labels must use a token text size");
});

test("general source contract: the route reads theme labels without the 46-theme code payload", () => {
  const source = readGeneralPage();
  const options = fs.readFileSync(
    path.join(process.cwd(), "features", "settings", "model", "code-block-theme-options.ts"),
    "utf8",
  );
  const styles = fs.readFileSync(
    path.join(process.cwd(), "features", "settings", "model", "code-block-theme-styles.ts"),
    "utf8",
  );
  const preview = fs.readFileSync(
    path.join(process.cwd(), "features", "settings", "components", "RichCodeBlock.tsx"),
    "utf8",
  );

  // General's static imports never reach the style-bearing registry or Prism.
  assert.doesNotMatch(source, /from\s+["']@\/features\/settings\/model\/code-block-themes["']/);
  assert.doesNotMatch(source, /react-syntax-highlighter/);
  assert.match(source, /from\s+["']@\/features\/settings\/model\/code-block-theme-options["']/);
  // The metadata module carries no runtime import of the syntax highlighter.
  assert.doesNotMatch(options, /^import\s+(?!type\b).*react-syntax-highlighter/m);
  // The preview chunk uses PrismLight (Python is its only registered language)
  // and loads at most the default style statically; every other theme is split
  // into its own dynamic import.
  assert.match(preview, /from\s+["']react-syntax-highlighter\/dist\/esm\/prism-light["']/);
  assert.doesNotMatch(preview, /from\s+["']react-syntax-highlighter["']/);
  assert.doesNotMatch(preview, /code-block-themes["']/);
  const staticStyles = [...styles.matchAll(/^import\s+\w+\s+from\s+["']react-syntax-highlighter\/dist\/esm\/styles\/prism\/[^"']+["']/gm)];
  assert.equal(staticStyles.length, 1, "Only one Prism style may be imported statically");
  const dynamicStyles = [...styles.matchAll(/import\(\s*["']react-syntax-highlighter\/dist\/esm\/styles\/prism\/[^"']+["']\s*\)/g)];
  assert.equal(
    dynamicStyles.length,
    CODE_BLOCK_THEME_OPTIONS.length - 1,
    "Every non-default theme needs its own dynamic style import",
  );
  for (const option of CODE_BLOCK_THEME_OPTIONS) {
    assert.match(
      styles,
      new RegExp(`^\\s+${option.id}:\\s`, "m"),
      `Theme ${option.id} has no lazy style loader`,
    );
  }
});
