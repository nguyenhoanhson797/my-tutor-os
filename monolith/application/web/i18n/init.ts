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
    //
    // The agent activity drawer's `activity` namespace is NOT here, English
    // included: its catalog is a lazy import in `ensureLanguage`, and the drawer
    // itself awaits `ensureActivityCatalog` before it renders. A static import
    // would put the drawer's strings in the root-app-shell chunk every route
    // downloads, which is what pushed the shell over its budget (item 79, PR A).
    en: { app: { ...enApp, ...enSettings } },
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
    // The `activity` namespace arrives by dynamic import, so a component can
    // mount before its namespace exists. Suspending there would blank the
    // drawer with no boundary to catch it; `useActivityCatalog` is the gate
    // that keeps `t()` from ever running against a missing catalog instead.
    react: { useSuspense: false },
  });

  _initialized = true;
  return i18n;
}

/** The `app` catalog imports. English's is in `initI18n`'s `resources` already. */
const APP_LOADERS: Partial<
  Record<
    AppLanguage,
    () => Promise<{
      app: { default: Record<string, string> };
      settings?: { default: Record<string, string> };
    }>
  >
> = {
  zh: async () => ({
    app: await import("@/locales/zh/app.json"),
    settings: await import("@/locales/zh/settings.json"),
  }),
  fr: async () => ({
    app: await import("@/locales/fr/app.json"),
    settings: await import("@/locales/fr/settings.json"),
  }),
  de: async () => ({
    app: await import("@/locales/de/app.json"),
    settings: await import("@/locales/de/settings.json"),
  }),
  uk: async () => ({
    app: await import("@/locales/uk/app.json"),
    settings: await import("@/locales/uk/settings.json"),
  }),
  pl: async () => ({
    app: await import("@/locales/pl/app.json"),
    settings: await import("@/locales/pl/settings.json"),
  }),
  vi: async () => ({
    app: await import("@/locales/vi/app.json"),
    settings: await import("@/locales/vi/settings.json"),
  }),
};

/** The `activity` catalog imports. All seven are lazy, English included. */
const ACTIVITY_LOADERS: Record<AppLanguage, () => Promise<{ default: Record<string, string> }>> = {
  en: () => import("@/locales/en/activity.json"),
  zh: () => import("@/locales/zh/activity.json"),
  fr: () => import("@/locales/fr/activity.json"),
  de: () => import("@/locales/de/activity.json"),
  uk: () => import("@/locales/uk/activity.json"),
  pl: () => import("@/locales/pl/activity.json"),
  vi: () => import("@/locales/vi/activity.json"),
};

/**
 * Add a locale's `app` namespace: the app catalog and the settings catalog merged,
 * exactly as the English bundle is built at init. This is what the shell calls
 * when the stored language changes; it never loads the `activity` namespace.
 */
export async function ensureLanguage(language: AppLanguage) {
  if (i18n.hasResourceBundle(language, "app")) return;
  const loader = APP_LOADERS[language];
  if (!loader) return;
  const files = await loader();
  i18n.addResourceBundle(
    language,
    "app",
    { ...files.app.default, ...(files.settings?.default ?? {}) },
    true,
    true,
  );
}

/**
 * The drawer's own gate: load the `activity` namespace for a locale, English
 * included. The drawer awaits this before it renders any `t()` in that
 * namespace; the app shell never calls it, so the catalog stays out of the
 * root-app-shell chunk every route downloads (item 79, PR A).
 */
export async function ensureActivityCatalog(language: AppLanguage) {
  if (i18n.hasResourceBundle(language, "activity")) return;
  const activity = await ACTIVITY_LOADERS[language]();
  i18n.addResourceBundle(language, "activity", activity.default, true, true);
}
