import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

const read = (relative: string) =>
  fs.readFileSync(path.resolve(process.cwd(), relative), "utf8");

test("settings layout installs independently memoized provider slices", () => {
  const layout = read("app/(settings)/settings/layout.tsx");
  for (const provider of [
    "UiSettingsProvider",
    "ModelCatalogProvider",
    "SettingsDraftProvider",
  ]) {
    assert.match(layout, new RegExp(`<${provider}>`));
  }

  const ui = read("features/settings/store/UiSettingsProvider.tsx");
  const catalog = read("features/settings/store/ModelCatalogProvider.tsx");
  const draft = read("features/settings/store/SettingsDraftProvider.tsx");
  for (const source of [ui, catalog, draft]) {
    assert.match(source, /useMemo/);
    assert.doesNotMatch(source, /\}, \[source\]\)/);
  }
});

test("General reads preferences from the UI slice and gates from the catalog slice", () => {
  const general = read(
    "features/settings/sections/GeneralSettingsPage.tsx",
  );
  assert.match(general, /useUiSettings\(\)/);
  // The catalog slice is only consulted for availability gates, never for a
  // preference value: preferences have the account-scoped UI slice as owner.
  assert.match(
    general,
    /const \{ catalogEditable, legacyAvailable \} = useSettings\(\)/,
  );
});

test("settings mounts one feature section on demand, never route modules", () => {
  const page = read("features/settings/components/SettingsPageContent.tsx");
  assert.match(page, /dynamic\(/);
  assert.match(page, /<Component key=\{key\}/);
  assert.doesNotMatch(page, /CategoryScroll/);
});
