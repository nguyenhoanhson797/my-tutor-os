import { initI18n } from "@/i18n/init";

// The studio components translate every string through the shared i18n
// instance. Initialising it here means tests assert on the English copy from
// locales/en/app.json instead of on translation keys.
initI18n("en");
