import i18n, { type Resource } from "i18next";
import { initReactI18next } from "react-i18next";

import enActivity from "@/locales/en/activity.json";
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
    //
    // The agent activity drawer's strings are their own file and their own
    // `activity` namespace (item 79, memo §1): the drawer is mounted by the
    // provider alone, so its catalog must not ride in every route's app bundle.
    en: { app: { ...enApp, ...enSettings }, activity: enActivity },
  };

  i18n.use(initReactI18next).init({
    resources,
    lng: normalizeLanguage(language),
    fallbackLng: "en",
    // Use a single default namespace to keep lookups simple.
    // We intentionally keep keySeparator disabled so keys like "Generating..." remain valid.
    defaultNS: "app",
    ns: ["app", "activity"],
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
  // added into the `app` namespace so `t("…")` keeps working unchanged. The
  // activity catalog is its own namespace, loaded beside them.
  if (language === "zh") {
    const [app, settings, activity] = await Promise.all([
      import("@/locales/zh/app.json"),
      import("@/locales/zh/settings.json"),
      import("@/locales/zh/activity.json"),
    ]);
    i18n.addResourceBundle("zh", "app", { ...app.default, ...settings.default }, true, true);
    i18n.addResourceBundle("zh", "activity", activity.default, true, true);
  }

  if (language === "fr") {
    const [app, settings, activity] = await Promise.all([
      import("@/locales/fr/app.json"),
      import("@/locales/fr/settings.json"),
      import("@/locales/fr/activity.json"),
    ]);
    i18n.addResourceBundle("fr", "app", { ...app.default, ...settings.default }, true, true);
    i18n.addResourceBundle("fr", "activity", activity.default, true, true);
  }

  if (language === "de") {
    const [app, settings, activity] = await Promise.all([
      import("@/locales/de/app.json"),
      import("@/locales/de/settings.json"),
      import("@/locales/de/activity.json"),
    ]);
    i18n.addResourceBundle("de", "app", { ...app.default, ...settings.default }, true, true);
    i18n.addResourceBundle("de", "activity", activity.default, true, true);
  }

  if (language === "uk") {
    const [app, settings, activity] = await Promise.all([
      import("@/locales/uk/app.json"),
      import("@/locales/uk/settings.json"),
      import("@/locales/uk/activity.json"),
    ]);
    i18n.addResourceBundle("uk", "app", { ...app.default, ...settings.default }, true, true);
    i18n.addResourceBundle("uk", "activity", activity.default, true, true);
  }

  if (language === "pl") {
    const [app, settings, activity] = await Promise.all([
      import("@/locales/pl/app.json"),
      import("@/locales/pl/settings.json"),
      import("@/locales/pl/activity.json"),
    ]);
    i18n.addResourceBundle("pl", "app", { ...app.default, ...settings.default }, true, true);
    i18n.addResourceBundle("pl", "activity", activity.default, true, true);
  }

  if (language === "vi") {
    const [app, settings, activity] = await Promise.all([
      import("@/locales/vi/app.json"),
      import("@/locales/vi/settings.json"),
      import("@/locales/vi/activity.json"),
    ]);
    i18n.addResourceBundle("vi", "app", { ...app.default, ...settings.default }, true, true);
    i18n.addResourceBundle("vi", "activity", activity.default, true, true);
  }
}
