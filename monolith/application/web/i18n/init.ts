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
    // The settings strings live in their own core file and identity-only
    // entries live in per-surface chunks under `locales/<locale>/catalogs/`; all
    // of them are merged into the same `app` namespace at runtime. English
    // loads only the core files: an identity key's value is the key, which
    // i18next returns when it misses. `ensureLanguage` loads core plus every
    // surface chunk for the other locales.
    //
    // The agent activity drawer's `activity` namespace is NOT here, English
    // included: its catalog is a lazy import in `ensureActivityCatalog`, and the
    // drawer itself awaits that before it renders. A static import would put the
    // drawer's strings in the root-app-shell chunk every route downloads, which
    // is what pushed the shell over its budget (PR A).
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

/**
 * A locale's app-namespace chunks: the core app/settings catalogs (authored
 * translations, interpolated strings and plural forms) plus the identity-only
 * catalogs split by product surface. English never loads the catalogs: an
 * identity key's value is the key, which i18next returns when it misses.
 */
type LocaleAppFiles = {
  app: { default: Record<string, string> };
  settings?: { default: Record<string, string> };
  catalogs?: { default: Record<string, string> }[];
};

/**
 * Every locale that is not English loads here. Each entry lists the core app and
 * settings files first, then all twelve surface catalogs in one fixed order, so
 * the merge below is deterministic and every locale ships the same file set
 * (an empty surface is `{}`). A new surface is added to all seven entries.
 */
const APP_LOADERS: Partial<Record<AppLanguage, () => Promise<LocaleAppFiles>>> = {
  zh: async () => {
    const [app, settings, ...catalogs] = await Promise.all([
      import("@/locales/zh/app.json"),
      import("@/locales/zh/settings.json"),
      import("@/locales/zh/catalogs/app-root.json"),
      import("@/locales/zh/catalogs/design.json"),
      import("@/locales/zh/catalogs/learner.json"),
      import("@/locales/zh/catalogs/market.json"),
      import("@/locales/zh/catalogs/multi.json"),
      import("@/locales/zh/catalogs/operator.json"),
      import("@/locales/zh/catalogs/other.json"),
      import("@/locales/zh/catalogs/platform.json"),
      import("@/locales/zh/catalogs/settings.json"),
      import("@/locales/zh/catalogs/shell.json"),
      import("@/locales/zh/catalogs/studio.json"),
      import("@/locales/zh/catalogs/unused.json"),
    ]);
    return { app, settings, catalogs };
  },
  fr: async () => {
    const [app, settings, ...catalogs] = await Promise.all([
      import("@/locales/fr/app.json"),
      import("@/locales/fr/settings.json"),
      import("@/locales/fr/catalogs/app-root.json"),
      import("@/locales/fr/catalogs/design.json"),
      import("@/locales/fr/catalogs/learner.json"),
      import("@/locales/fr/catalogs/market.json"),
      import("@/locales/fr/catalogs/multi.json"),
      import("@/locales/fr/catalogs/operator.json"),
      import("@/locales/fr/catalogs/other.json"),
      import("@/locales/fr/catalogs/platform.json"),
      import("@/locales/fr/catalogs/settings.json"),
      import("@/locales/fr/catalogs/shell.json"),
      import("@/locales/fr/catalogs/studio.json"),
      import("@/locales/fr/catalogs/unused.json"),
    ]);
    return { app, settings, catalogs };
  },
  de: async () => {
    const [app, settings, ...catalogs] = await Promise.all([
      import("@/locales/de/app.json"),
      import("@/locales/de/settings.json"),
      import("@/locales/de/catalogs/app-root.json"),
      import("@/locales/de/catalogs/design.json"),
      import("@/locales/de/catalogs/learner.json"),
      import("@/locales/de/catalogs/market.json"),
      import("@/locales/de/catalogs/multi.json"),
      import("@/locales/de/catalogs/operator.json"),
      import("@/locales/de/catalogs/other.json"),
      import("@/locales/de/catalogs/platform.json"),
      import("@/locales/de/catalogs/settings.json"),
      import("@/locales/de/catalogs/shell.json"),
      import("@/locales/de/catalogs/studio.json"),
      import("@/locales/de/catalogs/unused.json"),
    ]);
    return { app, settings, catalogs };
  },
  uk: async () => {
    const [app, settings, ...catalogs] = await Promise.all([
      import("@/locales/uk/app.json"),
      import("@/locales/uk/settings.json"),
      import("@/locales/uk/catalogs/app-root.json"),
      import("@/locales/uk/catalogs/design.json"),
      import("@/locales/uk/catalogs/learner.json"),
      import("@/locales/uk/catalogs/market.json"),
      import("@/locales/uk/catalogs/multi.json"),
      import("@/locales/uk/catalogs/operator.json"),
      import("@/locales/uk/catalogs/other.json"),
      import("@/locales/uk/catalogs/platform.json"),
      import("@/locales/uk/catalogs/settings.json"),
      import("@/locales/uk/catalogs/shell.json"),
      import("@/locales/uk/catalogs/studio.json"),
      import("@/locales/uk/catalogs/unused.json"),
    ]);
    return { app, settings, catalogs };
  },
  pl: async () => {
    const [app, settings, ...catalogs] = await Promise.all([
      import("@/locales/pl/app.json"),
      import("@/locales/pl/settings.json"),
      import("@/locales/pl/catalogs/app-root.json"),
      import("@/locales/pl/catalogs/design.json"),
      import("@/locales/pl/catalogs/learner.json"),
      import("@/locales/pl/catalogs/market.json"),
      import("@/locales/pl/catalogs/multi.json"),
      import("@/locales/pl/catalogs/operator.json"),
      import("@/locales/pl/catalogs/other.json"),
      import("@/locales/pl/catalogs/platform.json"),
      import("@/locales/pl/catalogs/settings.json"),
      import("@/locales/pl/catalogs/shell.json"),
      import("@/locales/pl/catalogs/studio.json"),
      import("@/locales/pl/catalogs/unused.json"),
    ]);
    return { app, settings, catalogs };
  },
  vi: async () => {
    const [app, settings, ...catalogs] = await Promise.all([
      import("@/locales/vi/app.json"),
      import("@/locales/vi/settings.json"),
      import("@/locales/vi/catalogs/app-root.json"),
      import("@/locales/vi/catalogs/design.json"),
      import("@/locales/vi/catalogs/learner.json"),
      import("@/locales/vi/catalogs/market.json"),
      import("@/locales/vi/catalogs/multi.json"),
      import("@/locales/vi/catalogs/operator.json"),
      import("@/locales/vi/catalogs/other.json"),
      import("@/locales/vi/catalogs/platform.json"),
      import("@/locales/vi/catalogs/settings.json"),
      import("@/locales/vi/catalogs/shell.json"),
      import("@/locales/vi/catalogs/studio.json"),
      import("@/locales/vi/catalogs/unused.json"),
    ]);
    return { app, settings, catalogs };
  },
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
 * Add a locale's `app` namespace: the core app and settings catalogs merged as
 * the English bundle is built at init, then every surface catalog on top. This
 * is what the shell calls when the stored language changes; it never loads the
 * `activity` namespace.
 */
export async function ensureLanguage(language: AppLanguage) {
  if (i18n.hasResourceBundle(language, "app")) return;
  const loader = APP_LOADERS[language];
  if (!loader) return;
  const files = await loader();
  const merged: Record<string, string> = {
    ...files.app.default,
    ...(files.settings?.default ?? {}),
  };
  for (const catalog of files.catalogs ?? []) Object.assign(merged, catalog.default);
  i18n.addResourceBundle(language, "app", merged, true, true);
}

/**
 * The drawer's own gate: load the `activity` namespace for a locale, English
 * included. The drawer awaits this before it renders any `t()` in that
 * namespace; the app shell never calls it, so the catalog stays out of the
 * root-app-shell chunk every route downloads (PR A).
 */
export async function ensureActivityCatalog(language: AppLanguage) {
  if (i18n.hasResourceBundle(language, "activity")) return;
  const activity = await ACTIVITY_LOADERS[language]();
  i18n.addResourceBundle(language, "activity", activity.default, true, true);
}
