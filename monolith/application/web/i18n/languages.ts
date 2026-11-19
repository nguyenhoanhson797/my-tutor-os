/** UI locales that have a selectable bundle in the upstream settings picker. Unchanged: /settings keeps this list. */
export const APP_LANGUAGES = [
  { code: "en", labelKey: "language.english" },
  { code: "zh", labelKey: "language.chinese" },
  { code: "fr", labelKey: "language.french" },
  { code: "de", labelKey: "language.german" },
  { code: "uk", labelKey: "language.ukrainian" },
  { code: "pl", labelKey: "language.polish" },
] as const;

/**
 * Languages the product shell's browser-only switcher offers, in switcher order.
 * Vietnamese is here and not in APP_LANGUAGES, so the upstream picker is unchanged.
 */
export const PRODUCT_LANGUAGES = ["en", "de", "fr", "pl", "uk", "zh", "vi"] as const;

export type AppLanguage = (typeof PRODUCT_LANGUAGES)[number];

/** Each language named in itself, so a user can find their own language. Not translated. */
export const LANGUAGE_NATIVE_NAMES: Record<AppLanguage, string> = {
  en: "English",
  de: "Deutsch",
  fr: "Français",
  pl: "Polski",
  uk: "Українська",
  zh: "中文",
  vi: "Tiếng Việt",
};

const SUPPORTED_CODES: ReadonlySet<string> = new Set(PRODUCT_LANGUAGES);

export function isAppLanguage(value: unknown): value is AppLanguage {
  return typeof value === "string" && SUPPORTED_CODES.has(value);
}

export function normalizeLanguage(value: unknown): AppLanguage {
  if (typeof value !== "string") return "en";
  const code = value.trim().toLowerCase().replaceAll("_", "-");
  const base = code.split("-", 1)[0];
  if (base === "zh" || base === "cn" || code === "chinese") return "zh";
  if (base === "fr" || code === "french") return "fr";
  if (base === "de" || code === "german" || code === "deutsch") return "de";
  if (base === "uk" || base === "ua" || code === "ukrainian") return "uk";
  if (base === "pl" || code === "polish" || code === "polski") return "pl";
  if (base === "vi" || code === "vietnamese") return "vi";
  return "en";
}
