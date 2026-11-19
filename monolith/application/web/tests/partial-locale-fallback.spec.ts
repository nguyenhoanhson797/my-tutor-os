import { expect, it } from "vitest";

import { ensureLanguage, initI18n } from "@/i18n/init";

it("uses English copy for a missing French translation", async () => {
  const i18n = initI18n("fr");
  await ensureLanguage("fr");
  await i18n.changeLanguage("fr");

  // French is fully translated today, so simulate a lagging key: the fallback
  // engine must serve the English copy for a key the locale does not have.
  const bundle = i18n.getResourceBundle("fr", "app") as Record<string, string>;
  delete bundle["common.save"];
  i18n.addResourceBundle("fr", "app", bundle, true, true);

  expect(i18n.t("common.save")).toBe("Save");
});

it("uses Ukrainian copy when a translation exists", async () => {
  const i18n = initI18n("uk");
  await ensureLanguage("uk");
  await i18n.changeLanguage("uk");

  expect(i18n.t("common.save")).toBe("зберегти");
});
