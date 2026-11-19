import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ensureLanguage, initI18n } from "@/i18n/init";
import { themeLabel } from "@/features/design/theme-label";

const i18n = initI18n("en");
const translate = (key: string, options: Record<string, unknown>) => String(i18n.t(key, options));

describe("gallery theme labels", () => {
  describe("in English", () => {
    beforeAll(async () => {
      await i18n.changeLanguage("en");
    });

    it("shows a built-in theme under its translation key", () => {
      expect(themeLabel(translate, "Pop")).toBe("Pop");
    });

    it("shows a runtime theme's literal label when no key exists", () => {
      expect(themeLabel(translate, "Ocean Breeze 2.0")).toBe("Ocean Breeze 2.0");
    });

    it("keeps a colon in a runtime label, even one that starts with a loaded namespace", () => {
      expect(themeLabel(translate, "Pro: Bold")).toBe("Pro: Bold");
      // Without the default, "app:Bold" is read as the key "Bold" in the "app" namespace.
      expect(themeLabel(translate, "app:Bold")).toBe("app:Bold");
    });
  });

  describe("in German", () => {
    beforeAll(async () => {
      await ensureLanguage("de");
      await i18n.changeLanguage("de");
    });

    afterAll(async () => {
      await i18n.changeLanguage("en");
    });

    it("translates a built-in theme name", () => {
      expect(themeLabel(translate, "High contrast")).toBe("Hoher Kontrast");
    });

    it("still shows a runtime label literally", () => {
      expect(themeLabel(translate, "Ocean Breeze 2.0")).toBe("Ocean Breeze 2.0");
    });
  });
});
