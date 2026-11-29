import i18n, { type Resource } from "i18next";
import { initReactI18next } from "react-i18next";

import enApp from "@/locales/en/app.json";
import enSettings from "@/locales/en/settings.json";
import { normalizeLanguage, type AppLanguage } from "./languages";

export { APP_LANGUAGES, isAppLanguage, normalizeLanguage } from "./languages";
export type { AppLanguage } from "./languages";

let _initialized = false;

export function initI18n(language?: unknown) {
  if (_initialized) return i18n;

  const resources: Resource = {
    // The settings strings live in their own file so a settings change never
    // edits the 7,000-key app catalog that the chat work also touches. They are
    // merged into the same `app` namespace, so every existing `t()` still
    // resolves and no component changes.
    en: { app: { ...enApp, ...enSettings } },
  };

  i18n.use(initReactI18next).init({
    resources,
    lng: normalizeLanguage(language),
    fallbackLng: "en",
    // Use a single default namespace to keep lookups simple.
    // We intentionally keep keySeparator disabled so keys like "Generating..." remain valid.
    defaultNS: "app",
    ns: ["app"],
    keySeparator: false,
    interpolation: {
      escapeValue: false,
    },
    returnEmptyString: false,
    returnNull: false,
  });

  _initialized = true;
  return i18n;
}

export async function ensureLanguage(language: AppLanguage) {
  if (i18n.hasResourceBundle(language, "app")) return;

  // Same merge as the English bundle: the settings catalog is its own file,
  // added into the `app` namespace so `t("…")` keeps working unchanged.
  if (language === "zh") {
    const [app, settings] = await Promise.all([
      import("@/locales/zh/app.json"),
      import("@/locales/zh/settings.json"),
    ]);
    i18n.addResourceBundle("zh", "app", { ...app.default, ...settings.default }, true, true);
  }

  if (language === "fr") {
    const [app, settings] = await Promise.all([
      import("@/locales/fr/app.json"),
      import("@/locales/fr/settings.json"),
    ]);
    i18n.addResourceBundle("fr", "app", { ...app.default, ...settings.default }, true, true);
  }

  if (language === "de") {
    const [app, settings] = await Promise.all([
      import("@/locales/de/app.json"),
      import("@/locales/de/settings.json"),
    ]);
    i18n.addResourceBundle("de", "app", { ...app.default, ...settings.default }, true, true);
  }

  if (language === "uk") {
    const [app, settings] = await Promise.all([
      import("@/locales/uk/app.json"),
      import("@/locales/uk/settings.json"),
    ]);
    i18n.addResourceBundle("uk", "app", { ...app.default, ...settings.default }, true, true);
  }

  if (language === "pl") {
    const [app, settings] = await Promise.all([
      import("@/locales/pl/app.json"),
      import("@/locales/pl/settings.json"),
    ]);
    i18n.addResourceBundle("pl", "app", { ...app.default, ...settings.default }, true, true);
  }

  if (language === "vi") {
    const [app, settings] = await Promise.all([
      import("@/locales/vi/app.json"),
      import("@/locales/vi/settings.json"),
    ]);
    i18n.addResourceBundle("vi", "app", { ...app.default, ...settings.default }, true, true);
  }
}
