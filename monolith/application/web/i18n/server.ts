import { createInstance } from "i18next";

import enApp from "@/locales/en/app.json";
import enSettings from "@/locales/en/settings.json";

/**
 * Server-side translation for page metadata.
 *
 * Server Components cannot import `@/i18n/init`: it registers `initReactI18next`,
 * which creates a React context at module scope, and that context has no React
 * instance in the server graph (the build fails collecting page data). This is a
 * bare i18next instance with the English bundle, which is all `<head>` needs; the
 * browser applies the visitor's locale after hydration.
 */
const instance = createInstance();

instance.init({
  resources: { en: { app: { ...enApp, ...enSettings } } },
  lng: "en",
  fallbackLng: "en",
  defaultNS: "app",
  ns: ["app"],
  keySeparator: false,
  interpolation: { escapeValue: false },
  returnEmptyString: false,
  returnNull: false,
  initImmediate: false,
});

export function serverT(key: string): string {
  return instance.t(key);
}
