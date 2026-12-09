import { act, cleanup, render, screen } from "@testing-library/react";
import i18n from "i18next";
import { afterEach, beforeAll, describe, expect, it } from "vitest";

import { ensureActivityCatalog, initI18n } from "@/i18n/init";

/**
 * The `activity` namespace is a lazy import (item 79, PR A): English included,
 * so it stays out of the root-app-shell chunk every route downloads. This spec
 * is the guard the engineering lead asked for: init must not carry the catalog, and the
 * loader must fill it on demand for any locale.
 *
 * The drawer's own use of the loader (the gate that keeps `t()` from running
 * against a missing bundle) is exercised on every case in `drawer.spec.tsx`,
 * which never preloads the catalog.
 */

beforeAll(() => {
  initI18n("en");
});

// Leave no mounted tree between cases: a namespace load resolving against a live
// tree is exactly the "suspended resource finished loading" warning the setup
// fails on.
afterEach(async () => {
  cleanup();
  await act(async () => {
    await Promise.resolve();
  });
});

describe("the lazy activity catalog", () => {
  it("initI18n builds only the app namespace, never the activity catalog", () => {
    // A fresh module's init resources hold English's `app` bundle and nothing in
    // `activity`; every locale's activity catalog is a dynamic import. If this
    // fails, the catalog is back in the root-app-shell chunk every route loads.
    expect(i18n.hasResourceBundle("en", "app")).toBe(true);
    expect(i18n.hasResourceBundle("zh", "activity")).toBe(false);
  });

  it("ensureActivityCatalog fills English on demand, and again is a no-op", async () => {
    i18n.removeResourceBundle("en", "activity");
    expect(i18n.hasResourceBundle("en", "activity")).toBe(false);

    await ensureActivityCatalog("en");
    expect(i18n.hasResourceBundle("en", "activity")).toBe(true);
    // The real copy, not the key echoed back.
    expect(i18n.t("Search", { ns: "activity" })).toBe("Search");
    expect(i18n.t("Jump to live · {{count}} new", { ns: "activity", count: 3 })).toBe(
      "Jump to live · 3 new",
    );

    await ensureActivityCatalog("en");
    expect(i18n.hasResourceBundle("en", "activity")).toBe(true);
  });

  it("an unasked locale stays absent, and loads only when asked", async () => {
    expect(i18n.hasResourceBundle("fr", "activity")).toBe(false);
    await ensureActivityCatalog("de");
    expect(i18n.hasResourceBundle("de", "activity")).toBe(true);

    // German carries a real translation, not the English key echoed back.
    const de = i18n.getResourceBundle("de", "activity") as Record<string, string>;
    expect(de["Agent activity"]).toBeTruthy();
    expect(de["Agent activity"]).not.toBe("Agent activity");
  });
});

