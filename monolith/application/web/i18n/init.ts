import i18n, { type Resource } from "i18next";
import { initReactI18next } from "react-i18next";

import enApp from "@/locales/en/app.json";
import enChat from "@/locales/en/chat.json";
import { normalizeLanguage, type AppLanguage } from "./languages";

export { APP_LANGUAGES, isAppLanguage, normalizeLanguage } from "./languages";
export type { AppLanguage } from "./languages";

let _initialized = false;

export function initI18n(language?: unknown) {
  if (_initialized) return i18n;

  const resources: Resource = {
    en: { app: enApp, chat: enChat },
  };

  i18n.use(initReactI18next).init({
    resources,
    lng: normalizeLanguage(language),
    fallbackLng: "en",
    // Use a single default namespace to keep lookups simple.
    // We intentionally keep keySeparator disabled so keys like "Generating..." remain valid.
    defaultNS: "app",
    ns: ["app", "chat"],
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

const bundles: Record<
  AppLanguage,
  () => Promise<{ app: Record<string, unknown>; chat: Record<string, unknown> }>
> = {
  en: async () => ({ app: enApp, chat: enChat }),
  zh: async () => ({
    app: (await import("@/locales/zh/app.json")).default,
    chat: (await import("@/locales/zh/chat.json")).default,
  }),
  fr: async () => ({
    app: (await import("@/locales/fr/app.json")).default,
    chat: (await import("@/locales/fr/chat.json")).default,
  }),
  de: async () => ({
    app: (await import("@/locales/de/app.json")).default,
    chat: (await import("@/locales/de/chat.json")).default,
  }),
  uk: async () => ({
    app: (await import("@/locales/uk/app.json")).default,
    chat: (await import("@/locales/uk/chat.json")).default,
  }),
  pl: async () => ({
    app: (await import("@/locales/pl/app.json")).default,
    chat: (await import("@/locales/pl/chat.json")).default,
  }),
  vi: async () => ({
    app: (await import("@/locales/vi/app.json")).default,
    chat: (await import("@/locales/vi/chat.json")).default,
  }),
};

export async function ensureLanguage(language: AppLanguage) {
  if (i18n.hasResourceBundle(language, "app")) return;

  const { app, chat } = await bundles[language]();
  i18n.addResourceBundle(language, "app", app, true, true);
  i18n.addResourceBundle(language, "chat", chat, true, true);
}
