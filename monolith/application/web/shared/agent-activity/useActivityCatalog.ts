"use client";

/**
 * The drawer's strings are lazy (item 79, PR A): the `activity` namespace is a
 * dynamic import, English included, so the catalog stays out of the
 * root-app-shell chunk every route downloads.
 *
 * Any component that renders `t()` in that namespace must wait for this hook to
 * return `true`. Rendering earlier does not throw — i18next simply echoes the
 * key back — which is exactly the silent failure a missing catalog produces, so
 * the gate is a hook rather than a comment.
 */

import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";

import i18n from "i18next";

import { ensureActivityCatalog } from "@/i18n/init";
import { normalizeLanguage, type AppLanguage } from "@/i18n/languages";

export function useActivityCatalog(): boolean {
  const { i18n: instance } = useTranslation("activity");
  const locale = normalizeLanguage(instance.language);
  // The locale whose catalog this hook has confirmed loaded. State is only
  // written from the promise callback, never synchronously in the effect.
  const [loaded, setLoaded] = useState<AppLanguage | null>(() =>
    i18n.hasResourceBundle(locale, "activity") ? locale : null,
  );

  useEffect(() => {
    if (loaded === locale) return;
    let active = true;
    void ensureActivityCatalog(locale).then(() => {
      if (active) setLoaded(locale);
    });
    return () => {
      active = false;
    };
  }, [loaded, locale]);

  return loaded === locale;
}
